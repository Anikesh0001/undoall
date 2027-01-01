# Undoall

**One undo button for your coding agents.**

[![Watch the 39 second story](media/cover.jpg)](https://github.com/Anikesh0001/undoall/releases/download/v0.1.0/undoall.mp4)

[Watch the 39 second story](https://github.com/Anikesh0001/undoall/releases/download/v0.1.0/undoall.mp4), with sound.

You ask Claude Code or Codex for something. It changes eleven files and deletes three. You want it back the way it was.

Undoall saves your folder before each request and after each answer. Open the timeline, pick the request, press undo. It also brings back files that were deleted or moved by a shell command, and it works in folders that don't use Git.

## Start

You need Node.js 20 or newer, on a Mac or Linux.

```sh
npm install -g github:Anikesh0001/undoall
undoall setup   # connect Claude Code and Codex
undoall         # open the timeline
```

Restart any agent that is already open. Codex asks you to approve new hooks: type `/hooks` and trust the Undoall ones. Until you do, Codex saves nothing.

This is version 0.1, made on 1 January 2027. If something goes wrong, please [open an issue](https://github.com/Anikesh0001/undoall/issues).

Two Claude Code accounts? Connect the second one with `undoall setup --config <its settings folder>`.

For any other agent, run it through Undoall. The whole run is saved as one or more steps:

```sh
undoall run -- your-agent
```

## What you can do

- **Undo one request**, even an old one. Later work in other files stays. If the same file was edited again in other lines, only the old change is taken out.
- **Bring back one file.**
- **Go back** to how the whole folder was before a request.
- **Undo the undo.** Every undo is saved as a step too.
- See every changed line before you decide.

If the same lines were edited again later, Undoall leaves that file alone and tells you. You can choose to replace it anyway.

After an undo, your agent is told which files changed, so it doesn't keep working from the old version.

Everything works in the terminal too: `undoall list`, `undoall show 1`, `undoall undo 1`, `undoall back 3`, `undoall help`.

## Where your files go

Nowhere. Snapshots stay in `~/.undoall` on your computer, readable only by your user. There is no account and no tracking, and Undoall has no dependencies. The timeline page is served only to your own computer.

Snapshots contain everything in the folder, **including files like `.env`**. They are deleted after 30 days. To delete them sooner, remove `~/.undoall`.

## What it does not do

- It only takes back files inside the project folder. It can't take back a database change, a sent message, a deployment or a `git push`.
- It doesn't save `.git`, `node_modules`, virtual environments and build caches. Undoing a request doesn't undo a commit. Add more folders to skip in `.undoallignore`, one per line.
- It doesn't protect your home folder itself. Start your agent inside a project.
- If two agents work in one folder at the same time, their changes can land in the same step. The timeline marks these.
- Very large folders (around 100,000 files) need a moment for the first snapshot. It is made in the background when the agent starts. Each request then takes about two seconds longer, before and after. Small projects don't notice it.
- It is not a backup. Keep using Git and real backups.
- On Linux, files over 64 MB are only saved on disks that support cloning (Btrfs, XFS).

## Remove it

`undoall remove` takes the hooks out of your settings and changes nothing else. Your snapshots stay until you delete `~/.undoall`.

## Tests

`npm test`

MIT license.
