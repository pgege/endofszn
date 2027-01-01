/**
 * How loudly to log a request the MCP transport refused. The agents' client first asks with the newest protocol
 * version it knows (`server/discover`), is told which versions this server speaks, and carries on with one of them:
 * that refusal is the negotiation working, so it's info. Every other refusal is a warning, so a real one stands out.
 */
export function refusalLevel(message: string, method: string): 'info' | 'warn' {
  return method === 'server/discover' && /Unsupported protocol version/.test(message) ? 'info' : 'warn';
}
