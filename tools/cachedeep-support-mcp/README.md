# CacheDeep Support MCP Server (Local Stdio)

Zero-dependency Node 22+ stdio MCP server for triaging CacheDeep support tickets safely.

## Security Model

- **Zero public exposure:** `/api/support-agent/*` is NOT mounted on public Caddy. Connect strictly via SSH loopback tunnel:
  ```bash
  ssh -N -L 8790:127.0.0.1:8790 root@<VPS_HOST>
  ```
- **Draft-first hard default:** Tokens are created in Admin Console (`#/tickets?tab=mcp`) with `safe_mode = 1` and global `ai_send_enabled = 0`. Calling `send_reply` automatically downgrades to `draft_reply` for human review.
- **No dangerous tools:** Zero refund, credit, API-key, password-reset, raw SQL, or outbound URL-fetch tools exist.
- **Header-only Bearer token:** `cdmcp_...` sent strictly in `Authorization: Bearer`. Query tokens are rejected with `401`.

## MCP Client Config Example

```json
{
  "mcpServers": {
    "cachedeep-support": {
      "command": "node",
      "args": ["D:/CacheDeep/RuiC-pixel-explainer/RuiC-pixel-explainer/tools/cachedeep-support-mcp/index.js"],
      "env": {
        "CACHEDEEP_SUPPORT_API": "http://127.0.0.1:8790/api/support-agent",
        "CACHEDEEP_MCP_TOKEN": "cdmcp_REPLACE_WITH_TOKEN_FROM_ADMIN_CONSOLE"
      }
    }
  }
}
```
