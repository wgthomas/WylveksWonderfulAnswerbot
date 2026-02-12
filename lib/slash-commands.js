/**
 * Slash Command Resolver
 * Discovers and expands Claude Code slash commands from user + project directories.
 */

import { readFileSync, readdirSync, existsSync } from 'fs';
import { join, basename } from 'path';
import { homedir } from 'os';

const USER_COMMANDS_DIR = join(homedir(), '.claude', 'commands');

class SlashCommands {
  list(cwd) {
    const commands = new Map();
    this._scanDir(USER_COMMANDS_DIR, 'user', commands);
    if (cwd) {
      const projectDir = join(cwd, '.claude', 'commands');
      this._scanDir(projectDir, 'project', commands);
    }
    return Array.from(commands.values());
  }

  resolve(name, args, cwd) {
    if (cwd) {
      const projectFile = join(cwd, '.claude', 'commands', `${name}.md`);
      const result = this._readCommand(projectFile, 'project');
      if (result) return { ...result, prompt: this._buildPrompt(result.body, args) };
    }
    const userFile = join(USER_COMMANDS_DIR, `${name}.md`);
    const result = this._readCommand(userFile, 'user');
    if (result) return { ...result, prompt: this._buildPrompt(result.body, args) };
    return null;
  }

  parse(prompt) {
    const trimmed = prompt.trim();
    if (!trimmed.startsWith('/')) return null;
    const match = trimmed.match(/^\/([a-zA-Z0-9_-]+)(.*)$/);
    if (!match) return null;
    return { name: match[1], args: match[2].trim() };
  }

  _scanDir(dir, source, map) {
    if (!existsSync(dir)) return;
    try {
      for (const file of readdirSync(dir)) {
        if (!file.endsWith('.md')) continue;
        const name = basename(file, '.md');
        const result = this._readCommand(join(dir, file), source);
        if (result) {
          map.set(name, { name, description: result.description, source });
        }
      }
    } catch {}
  }

  _readCommand(filePath, source) {
    if (!existsSync(filePath)) return null;
    try {
      const content = readFileSync(filePath, 'utf-8');
      const { frontmatter, body } = this._parseFrontmatter(content);
      return { description: frontmatter.description || '', body, source };
    } catch {
      return null;
    }
  }

  _parseFrontmatter(content) {
    const normalized = content.replace(/\r\n/g, '\n');
    const match = normalized.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    if (!match) return { frontmatter: {}, body: normalized };
    const frontmatter = {};
    for (const line of match[1].split('\n')) {
      const kv = line.match(/^(\w+):\s*(.+)$/);
      if (kv) frontmatter[kv[1]] = kv[2].trim();
    }
    return { frontmatter, body: match[2].trim() };
  }

  _buildPrompt(body, args) {
    if (body.includes('$ARGUMENTS')) {
      return body.replace(/\$ARGUMENTS/g, args || '');
    }
    if (args) return `${body}\n\n${args}`;
    return body;
  }
}

export default new SlashCommands();
