# Claude Web Lab — Deployment Guide

## Quick Start

```bash
# 1. Extract the package
tar xzf claude-web-lab.tar.gz
cd claude-web-lab

# 2. Set your API proxy (adjust to your environment)
export ANTHROPIC_BASE_URL="https://your-litellm-proxy/v1"
export ANTHROPIC_API_KEY="your-api-key"

# 3. Start the server
node server.js
# => Claude Assistant running at http://0.0.0.0:3456

# 4. Open in browser: http://your-server:3456
```

## Branding & Configuration

Everything is controlled via `config.json`. Edit it before starting.

### config.json Reference

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | App name shown in sidebar, page title, empty state |
| `tagline` | string | Subtitle shown on empty state |
| `icon` | string | HTML entity for empty state icon (e.g. `&#9889;`) |
| `pageTitle` | string | Browser tab title |
| `defaultCwd` | string | Default working directory for new sessions |
| `defaultModel` | string | Default model ID for new sessions |
| `models` | array | Model options: `[{ "id": "model-id", "label": "Display Name" }]` |
| `systemPrompt` | string | Custom system prompt (replaces Claude Code preset) |
| `permissionMode` | string | `bypassPermissions`, `default`, `plan`, `dontAsk` |
| `mcpServers` | object | MCP server configs (see below) |
| `allowedTools` | array | Whitelist of tool names (empty = all allowed) |
| `disallowedTools` | array | Blacklist of tool names |
| `thinkingSayings` | array | Loading messages shown while Claude thinks |
| `showCostTracker` | bool | Show/hide cost in sidebar |
| `showModelSelector` | bool | Show/hide model dropdown |
| `showCwdInHeader` | bool | Show/hide working directory |
| `showSlashCommands` | bool | Enable/disable slash command autocomplete |
| `port` | number | Server port (default: 3456) |
| `host` | string | Bind address (default: 0.0.0.0) |

### MCP Server Configuration

Add MCP servers in the `mcpServers` object. Each key is the server name.

**Stdio (local process):**
```json
{
  "mcpServers": {
    "confluence": {
      "command": "uvx",
      "args": ["mcp-atlassian"],
      "env": {
        "CONFLUENCE_URL": "https://confluence.yourcompany.com",
        "CONFLUENCE_PERSONAL_TOKEN": "your-token"
      }
    }
  }
}
```

**SSE (remote server):**
```json
{
  "mcpServers": {
    "confluence": {
      "type": "sse",
      "url": "https://mcp-server.yourcompany.com/sse",
      "headers": {
        "Authorization": "Bearer your-token"
      }
    }
  }
}
```

### Tool Restrictions

Lock users to specific MCP tools only:
```json
{
  "allowedTools": ["mcp__confluence__*"],
  "disallowedTools": ["Bash", "Write", "Edit"]
}
```

### Example: Confluence Search Assistant

```json
{
  "name": "Confluence Search",
  "tagline": "Search and browse Confluence pages with AI assistance.",
  "icon": "&#128269;",
  "pageTitle": "Confluence Search",
  "defaultCwd": "/tmp",
  "defaultModel": "claude-sonnet-4-5-20250929",
  "models": [
    { "id": "claude-sonnet-4-5-20250929", "label": "Sonnet 4.5" }
  ],
  "systemPrompt": "You are a Confluence assistant. Help users search, read, and summarize Confluence pages. Be concise and link to source pages when possible.",
  "mcpServers": {
    "confluence": {
      "command": "uvx",
      "args": ["mcp-atlassian"],
      "env": {
        "CONFLUENCE_URL": "https://confluence.yourcompany.com",
        "CONFLUENCE_PERSONAL_TOKEN": "YOUR_TOKEN_HERE"
      }
    }
  },
  "allowedTools": ["mcp__confluence__*"],
  "disallowedTools": ["Bash", "Write", "Edit"],
  "thinkingSayings": [
    "Searching Confluence...", "Reading pages...", "Summarizing...",
    "Cross-referencing...", "Finding answers...", "Scanning spaces..."
  ],
  "showCostTracker": false,
  "showModelSelector": false,
  "showCwdInHeader": false,
  "showSlashCommands": false,
  "port": 3456,
  "host": "0.0.0.0"
}
```

## RHEL9 Prerequisites

```bash
# Node.js 18+ (if not already installed)
curl -fsSL https://rpm.nodesource.com/setup_18.x | sudo bash -
sudo dnf install -y nodejs

# Claude Code (if using npm method)
npm install -g @anthropic-ai/claude-code

# For Confluence MCP (Python-based)
sudo dnf install -y python3 python3-pip
pip3 install mcp-atlassian
```

## Running as a Service (systemd)

```bash
sudo tee /etc/systemd/system/claude-web.service << 'EOF'
[Unit]
Description=Claude Web Lab
After=network.target

[Service]
Type=simple
User=your-user
WorkingDirectory=/opt/claude-web-lab
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=5
Environment=ANTHROPIC_BASE_URL=https://your-proxy/v1
Environment=ANTHROPIC_API_KEY=your-key

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now claude-web
```

## Behind nginx (optional)

```nginx
server {
    listen 443 ssl;
    server_name claude.yourlab.local;

    ssl_certificate /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;

    location / {
        proxy_pass http://127.0.0.1:3456;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_buffering off;
        proxy_cache off;
    }
}
```

## File Size Check

All files must be under 1GB for lab import. The entire package with node_modules is ~95MB.
