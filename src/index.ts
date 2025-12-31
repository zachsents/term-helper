#!/usr/bin/env node

import { spawn } from "node:child_process"
import { input, select } from "@inquirer/prompts"
import { generateObject } from "ai"
import cliSpinners from "cli-spinners"
import { program } from "commander"
import ora from "ora"
import { z } from "zod"

const DEFAULT_MODEL = "openai/gpt-5.2"

type Message =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string }

interface Options {
  debug: boolean
  model: string
  explain: boolean
}

const baseSchema = z.object({
  command: z.string().describe("The shell command to execute"),
})

const schemaWithExplanation = baseSchema.extend({
  explanation: z
    .string()
    .describe("A brief explanation of what this command does"),
})

interface CommandResult {
  command: string
  explanation?: string
}

/** Detects the current shell from the SHELL env var */
function detectShell(): string {
  const shell = process.env.SHELL ?? "/bin/sh"
  return shell.split("/").pop() ?? "sh"
}

/** Logs a debug message */
function logDebug(options: Options, message: string) {
  if (options.debug) {
    console.log(`\x1b[33m[debug]\x1b[0m ${message}`)
  }
}

/** Generates a shell command using message history */
async function generateCommand(
  messages: Message[],
  options: Options,
): Promise<CommandResult> {
  const spinner = ora({
    text: "Generating command...",
    spinner: cliSpinners.dots,
  }).start()

  const start = performance.now()
  const schema = options.explain ? schemaWithExplanation : baseSchema

  const { object, usage } = await generateObject({
    model: options.model,
    schema,
    messages,
  })

  const elapsed = performance.now() - start
  spinner.stop()

  logDebug(options, `Model: ${options.model}`)
  logDebug(options, `AI generation: ${elapsed.toFixed(0)}ms`)
  if (usage) {
    logDebug(
      options,
      `Tokens: ${usage.inputTokens} input, ${usage.outputTokens} output`,
    )
  }

  return object
}

/** Executes a command in the current shell */
async function executeCommand(command: string, options: Options) {
  console.log(`\x1b[2m$ ${command}\x1b[0m`)

  const start = performance.now()

  await new Promise<void>((resolve) => {
    const proc = spawn(command, { shell: true, stdio: "inherit" })
    proc.on("close", () => resolve())
  })

  logDebug(
    options,
    `Command execution: ${(performance.now() - start).toFixed(0)}ms`,
  )
}

type ConfirmAction = "run" | "revise" | "cancel"

/** Prompts user to confirm, revise, or cancel the command */
async function confirmCommand(): Promise<ConfirmAction> {
  return select({
    message: `Run this command?`,
    choices: [
      { name: "Yes, run it", value: "run" as const },
      { name: "Revise", value: "revise" as const },
      { name: "Cancel", value: "cancel" as const },
    ],
  })
}

/** Gets follow-up prompt from user to revise the command */
async function getFollowUp(): Promise<string> {
  return input({
    message: ">",
  })
}

/** Builds the system message for command generation */
function buildSystemMessage(shell: string): Message {
  return {
    role: "system",
    content: `You are a command-line expert. Generate shell commands for the user's requests.
The user is using ${shell} shell. Only respond with valid commands for this shell.
Keep commands simple and safe. Prefer common, well-known utilities.`,
  }
}

/** Main handler for processing a prompt and running the generated command */
async function handlePrompt(prompt: string, options: Options) {
  const shell = detectShell()
  logDebug(options, `Detected shell: ${shell}`)

  const messages: Message[] = [
    buildSystemMessage(shell),
    { role: "user", content: prompt },
  ]

  let result = await generateCommand(messages, options)
  messages.push({ role: "assistant", content: JSON.stringify(result) })

  console.log(`\x1b[36m${result.command}\x1b[0m`)
  if (result.explanation) {
    console.log(`\x1b[2m${result.explanation}\x1b[0m`)
  }

  while (true) {
    const action = await confirmCommand()

    if (action === "run") {
      await executeCommand(result.command, options)
      break
    }

    if (action === "revise") {
      const followUp = await getFollowUp()
      if (!followUp.trim()) {
        continue
      }
      messages.push({ role: "user", content: followUp })
      result = await generateCommand(messages, options)
      messages.push({ role: "assistant", content: JSON.stringify(result) })
      console.log(`\x1b[36m${result.command}\x1b[0m`)
      if (result.explanation) {
        console.log(`\x1b[2m${result.explanation}\x1b[0m`)
      }
      continue
    }

    // cancel
    console.log("Cancelled.")
    break
  }
}

/** Prompts the user for input when no argument is provided */
async function promptMode(options: Options) {
  const prompt = await input({
    message: ">",
  })

  if (!prompt.trim()) {
    console.log("No input provided.")
    process.exit(0)
  }

  await handlePrompt(prompt, options)
}

async function main() {
  program
    .name("ai")
    .description("AI-powered command generator")
    .option("-d, --debug", "Show debug info and timings")
    .option("-m, --model <model>", "AI model to use", DEFAULT_MODEL)
    .option("-e, --explain", "Include explanation of the command")
    .argument("[prompt...]", "Natural language description of the command")
    .action(
      async (
        promptParts: string[],
        rawOptions: { debug?: boolean; model?: string; explain?: boolean },
      ) => {
        const options: Options = {
          debug: rawOptions.debug ?? false,
          model: rawOptions.model ?? DEFAULT_MODEL,
          explain: rawOptions.explain ?? false,
        }
        const prompt = promptParts.join(" ")

        if (prompt) {
          await handlePrompt(prompt, options)
        } else {
          await promptMode(options)
        }
      },
    )

  await program.parseAsync()
}

main().catch((error: unknown) => {
  if (error instanceof Error && error.name === "ExitPromptError") {
    process.exit(0)
  }
  throw error
})
