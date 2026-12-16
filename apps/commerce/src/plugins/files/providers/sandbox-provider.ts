/**
 * The port for the sandbox the assistants work with chat files in (files_run): a machine with Python and document
 * tools, no access to the store, where commands run in a working folder holding files/, work/ and output/. Adding a
 * provider is one adapter file and a line in SANDBOX_PROVIDERS (router.ts).
 */

export interface CommandResult {
    stdout: string;
    stderr: string;
    exitCode: number;
}

export interface SandboxProvider {
    /** The name used in FILES_SANDBOX_PROVIDER. */
    readonly name: string;
    /** Starts a sandbox that lives for at most `seconds`, and returns its id. */
    start(label: string, seconds: number): Promise<string>;
    /** Runs a bash command in the sandbox's working folder. */
    exec(id: string, command: string): Promise<CommandResult>;
    alive(id: string): Promise<boolean>;
    stop(id: string): Promise<void>;
}
