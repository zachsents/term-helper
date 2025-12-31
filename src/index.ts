#!/usr/bin/env node

import { execSync } from "node:child_process"
import { confirm, input } from "@inquirer/prompts"
import { stepCountIs, tool, ToolLoopAgent } from "ai"
import cliSpinners from "cli-spinners"
import { program } from "commander"
import ora from "ora"
import { z } from "zod"

const DEFAULT_MODEL = "openai/gpt-5.2"

interface Options {
  debug: boolean
  model: string
}

let activeSpinner: ReturnType<typeof ora> | null = null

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

/** Creates the agent with the runCommand tool */
function createAgent(options: Options) {
  const shell = detectShell()

  const runCommandTool = tool({
    description: "Execute a shell command. Returns success or error output.",
    inputSchema: z.object({
      command: z.string().describe("The shell command to execute"),
    }),
    execute: async ({ command }) => {
      activeSpinner?.stop()
      console.log(`\x1b[36m${command}\x1b[0m`)

      const confirmed = await confirm({
        message: "Run this command?",
        default: true,
      })

      if (!confirmed) {
        console.log("Cancelled.")
        process.exit(0)
      }

      console.log(`\x1b[2m$ ${command}\x1b[0m`)

      const start = performance.now()

      try {
        const output = execSync(command, {
          encoding: "utf-8",
          stdio: ["inherit", "pipe", "pipe"],
          shell: shell,
        })

        logDebug(
          options,
          `Command execution: ${(performance.now() - start).toFixed(0)}ms`,
        )

        if (output.trim()) {
          console.log(output)
        }

        return {
          success: true,
          output: output || "Command completed successfully.",
        }
      } catch (err) {
        logDebug(
          options,
          `Command execution: ${(performance.now() - start).toFixed(0)}ms`,
        )

        const error = err as { stderr?: string; message?: string }
        const errorOutput = error.stderr || error.message || "Command failed"
        console.error(`\x1b[31m${errorOutput}\x1b[0m`)

        activeSpinner = ora({
          text: "Thinking...",
          spinner: cliSpinners.dots,
        }).start()

        return { success: false, error: errorOutput }
      }
    },
  })

  return new ToolLoopAgent({
    model: options.model,
    instructions: `You are a command-line expert. Generate and run shell commands for the user's requests.
The user is using ${shell} shell. Only use valid commands for this shell.
Keep commands simple and safe. Prefer common, well-known utilities.
Use the runCommand tool to execute commands. If a command fails, analyze the error and try a different approach.
If a command might fail intentionally or the error is expected, handle it in the command itself (e.g., use || true, or check exit codes).`,
    tools: {
      runCommand: runCommandTool,
    },
    stopWhen: stepCountIs(5),
  })
}

/** Main handler for processing a prompt */
async function handlePrompt(prompt: string, options: Options) {
  logDebug(options, `Detected shell: ${detectShell()}`)
  logDebug(options, `Model: ${options.model}`)

  const agent = createAgent(options)

  activeSpinner = ora({
    text: "Thinking...",
    spinner: cliSpinners.dots,
  }).start()

  const start = performance.now()

  const result = await agent.generate({ prompt })

  activeSpinner.stop()
  activeSpinner = null

  logDebug(options, `Total time: ${(performance.now() - start).toFixed(0)}ms`)
  logDebug(options, `Steps: ${result.steps.length}`)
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
    .argument("[prompt...]", "Natural language description of the command")
    .action(
      async (
        promptParts: string[],
        rawOptions: { debug?: boolean; model?: string },
      ) => {
        const options: Options = {
          debug: rawOptions.debug ?? false,
          model: rawOptions.model ?? DEFAULT_MODEL,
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
