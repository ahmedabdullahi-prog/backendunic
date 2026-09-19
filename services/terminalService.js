import { randomUUID } from "crypto";

const ALLOWED_COMMANDS = new Set([
  "help",
  "ls",
  "pwd",
  "cd",
  "mkdir",
  "touch",
  "cat",
  "echo",
  "whoami",
  "clear",
  "tree",
]);

const sessions = new Map();

function createVirtualFs() {
  return {
    "/home/student": {
      type: "dir",
      children: {
        Desktop: { type: "dir", children: {} },
        Documents: { type: "dir", children: {} },
        Downloads: { type: "dir", children: {} },
        "lab.sh": { type: "file", content: "#!/bin/bash\necho Hello from lab.sh" },
      },
    },
  };
}

function getSession(sessionId, userId) {
  if (!sessions.has(sessionId)) {
    sessions.set(sessionId, {
      userId,
      cwd: "/home/student",
      fs: createVirtualFs(),
      createdAt: Date.now(),
    });
  }
  return sessions.get(sessionId);
}

function resolvePath(cwd, target) {
  if (target.startsWith("/")) return target.replace(/\/+$/, "") || "/";
  const parts = cwd.split("/").filter(Boolean);
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return "/" + parts.join("/");
}

function getNode(fs, absPath) {
  if (absPath === "/") return { type: "dir", children: fs["/home/student"] ? { home: fs["/home/student"] } : {} };
  const segments = absPath.split("/").filter(Boolean);
  let node = fs;
  let current = "";
  for (const seg of segments) {
    current += "/" + seg;
    if (!node[current]) return null;
    node = node[current].children ?? node[current];
  }
  return node[current] ?? node;
}

function listDir(fs, absPath) {
  const entry = fs[absPath];
  if (!entry || entry.type !== "dir") return null;
  return Object.keys(entry.children);
}

function runSimulatedCommand(session, raw) {
  const trimmed = raw.trim();
  if (!trimmed) return { output: "" };

  const [cmd, ...args] = trimmed.split(/\s+/);

  if (!ALLOWED_COMMANDS.has(cmd)) {
    return { output: `bash: ${cmd}: command not found` };
  }

  if (cmd === "help") {
    return { output: "Available: help, ls, pwd, cd, mkdir, touch, cat, echo, whoami, clear, tree" };
  }
  if (cmd === "whoami") return { output: "student" };
  if (cmd === "pwd") return { output: session.cwd };
  if (cmd === "clear") return { output: "", clear: true };
  if (cmd === "echo") return { output: args.join(" ") };

  if (cmd === "ls") {
    const target = args[0] ? resolvePath(session.cwd, args[0]) : session.cwd;
    const items = listDir(session.fs, target);
    if (!items) return { output: `ls: cannot access '${target}': No such file or directory` };
    return { output: items.join("  ") };
  }

  if (cmd === "cd") {
    const target = args[0] || "/home/student";
    const next = resolvePath(session.cwd, target);
    const items = listDir(session.fs, next);
    if (!items) return { output: `cd: ${target}: No such file or directory` };
    session.cwd = next;
    return { output: "" };
  }

  if (cmd === "mkdir") {
    const name = args[0];
    if (!name) return { output: "mkdir: missing operand" };
    const full = resolvePath(session.cwd, name);
    const parent = full.substring(0, full.lastIndexOf("/")) || "/home/student";
    const base = full.split("/").pop();
    const parentEntry = session.fs[parent];
    if (!parentEntry) return { output: `mkdir: cannot create directory '${name}': No such file or directory` };
    if (parentEntry.children[base]) return { output: `mkdir: cannot create directory '${name}': File exists` };
    parentEntry.children[base] = { type: "dir", children: {} };
    return { output: "" };
  }

  if (cmd === "touch") {
    const name = args[0];
    if (!name) return { output: "touch: missing file operand" };
    const full = resolvePath(session.cwd, name);
    const parent = full.substring(0, full.lastIndexOf("/"));
    const base = full.split("/").pop();
    const parentEntry = session.fs[parent];
    if (!parentEntry) return { output: `touch: cannot touch '${name}': No such file or directory` };
    parentEntry.children[base] = { type: "file", content: "" };
    return { output: "" };
  }

  if (cmd === "cat") {
    const name = args[0];
    if (!name) return { output: "cat: missing file operand" };
    const full = resolvePath(session.cwd, name);
    const parent = full.substring(0, full.lastIndexOf("/"));
    const base = full.split("/").pop();
    const parentEntry = session.fs[parent];
    const file = parentEntry?.children?.[base];
    if (!file || file.type !== "file") return { output: `cat: ${name}: No such file or directory` };
    return { output: file.content || "" };
  }

  if (cmd === "tree") {
    const walk = (dirPath, prefix = "") => {
      const items = listDir(session.fs, dirPath);
      if (!items) return "";
      return items
        .map((name, i) => {
          const isLast = i === items.length - 1;
          const line = `${prefix}${isLast ? "└── " : "├── "}${name}`;
          const childPath = resolvePath(dirPath, name);
          const child = session.fs[childPath];
          if (child?.type === "dir") {
            return line + "\n" + walk(childPath, prefix + (isLast ? "    " : "│   "));
          }
          return line;
        })
        .join("\n");
    };
    return { output: session.cwd + "\n" + walk(session.cwd) };
  }

  return { output: "" };
}

export function createTerminalSession(userId) {
  const sessionId = randomUUID();
  getSession(sessionId, userId);
  return {
    sessionId,
    mode: "simulated",
    welcome: "Ubuntu 22.04 LTS — sandboxed terminal (simulated mode)\nType 'help' for available commands.",
  };
}

export function executeTerminalCommand({ sessionId, userId, command }) {
  const session = getSession(sessionId, userId);
  if (session.userId !== userId) {
    return { ok: false, output: "Session access denied." };
  }
  const result = runSimulatedCommand(session, command);
  return { ok: true, ...result, cwd: session.cwd, mode: "simulated" };
}

export function destroyTerminalSession(sessionId) {
  sessions.delete(sessionId);
}
