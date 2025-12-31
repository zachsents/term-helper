#!/usr/bin/env bun

import { openai } from "@ai-sdk/openai"
import { input, select } from "@inquirer/prompts"
import { generateObject } from "ai"
import cliSpinners from "cli-spinners"
import { program } from "commander"
import ora from "ora"
import { z } from "zod"

const commandSchema = z.object({
  command: z.string().describe("The shell command to execute"),
  explanation: z
    .string()
    .describe("A brief explanation of what this command does"),
})

/** Detects the current shell from the SHELL env var */
function detectShell(): string {
  const shell = process.env.SHELL ?? "/bin/sh"
  return shell.split("/").pop() ?? "sh"
}

/** Generates a shell command from a natural language prompt */
async function generateCommand(prompt: string, shell: string) {
  const spinner = ora({
    text: "Generating command...",
    spinner: cliSpinners.dots,
  }).start()

  const { object } = await generateObject({
    model: openai("gpt-5-mini"),
    schema: commandSchema,
    prompt: `You are a command-line expert. Generate a shell command for the following request.
The user is using ${shell} shell. Only respond with valid commands for this shell.
Keep commands simple and safe. Prefer common, well-known utilities.

Request: ${prompt}`,
  })

  spinner.stop()
  return object
}

/** Executes a command in the current shell */
async function executeCommand(command: string) {
  console.log(`\n\x1b[2m$ ${command}\x1b[0m\n`)

  const proc = Bun.spawn(["sh", "-c", command], {
    stdout: "inherit",
    stderr: "inherit",
    stdin: "inherit",
  })

  await proc.exited
}

type ConfirmAction = "run" | "edit" | "cancel"

/** Prompts user to confirm, edit, or cancel the command */
async function confirmCommand(): Promise<ConfirmAction> {
  return select({
    message: `Run this command?`,
    choices: [
      { name: "Yes, run it", value: "run" as const },
      { name: "Edit command", value: "edit" as const },
      { name: "Cancel", value: "cancel" as const },
    ],
  })
}

/** Gets edited command from user */
async function getEditedCommand(original: string): Promise<string> {
  return input({
    message: "Edit command:",
    default: original,
  })
}

/** Main handler for processing a prompt and running the generated command */
async function handlePrompt(prompt: string) {
  const shell = detectShell()
  const { command, explanation } = await generateCommand(prompt, shell)

  console.log(`\n\x1b[36m${command}\x1b[0m`)
  console.log(`\x1b[2m${explanation}\x1b[0m\n`)

  let currentCommand = command

  while (true) {
    const action = await confirmCommand()

    if (action === "run") {
      await executeCommand(currentCommand)
      break
    }

    if (action === "edit") {
      currentCommand = await getEditedCommand(currentCommand)
      console.log(`\n\x1b[36m${currentCommand}\x1b[0m\n`)
      continue
    }

    // cancel
    console.log("Cancelled.")
    break
  }
}

/** Prompts the user for input when no argument is provided */
async function promptMode() {
  const prompt = await input({
    message: ">",
  })

  if (!prompt.trim()) {
    console.log("No input provided.")
    process.exit(0)
  }

  await handlePrompt(prompt)
}

program
  .name("ai")
  .description("AI-powered command generator")
  .argument("[prompt...]", "Natural language description of the command")
  .action(async (promptParts: string[]) => {
    const prompt = promptParts.join(" ")

    if (prompt) {
      await handlePrompt(prompt)
    } else {
      await promptMode()
    }
  })

program.parse()
