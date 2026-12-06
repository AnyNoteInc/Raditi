/** Lists every problem at once; names variables, never their values. `subject` names the app. */
export class ConfigError extends Error {
  readonly problems: readonly string[]

  constructor(problems: readonly string[], subject: string) {
    super(`Invalid ${subject} configuration:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
    this.name = 'ConfigError'
    this.problems = problems
  }
}

/**
 * The reader of the parts of a configuration: a part that throws leaves its message among
 * `problems` and reads as undefined, so ConfigError lists every problem at once.
 */
export function configSections(problems: string[]): <T>(read: () => T) => T | undefined {
  return (read) => {
    try {
      return read()
    } catch (err) {
      problems.push(err instanceof Error ? err.message : String(err))
      return undefined
    }
  }
}
