# Private beta (HANDOFF §9, Phase 4 "You")

Goal: 10–20 React developers try Rendertrail on their own code; fix their top 3 complaints.
**Done when** (Phase 4): a stranger installs it and gets a result in under 5 minutes.

## Who to invite

- React developers who ship a real app (any size), on macOS or Windows, with Claude Desktop or Claude Code.
- A mix: about half who know React DevTools' profiler, half who never opened it.
- Not people who helped build it, and not the junior-test participants.

## The invite (copy, fill in the name, send yourself)

> Subject: Try a tool that explains why your React UI feels slow (15 minutes)
>
> Hi {name},
>
> I'm building Rendertrail, an open-source add-on for Claude. You ask Claude why part of your React
> app feels slow; Rendertrail records how your components render while it types or clicks in a
> headless Chrome, and Claude explains the main problem, the line to change, and checks the fix.
>
> Would you try it on one component of yours that feels slow, and tell me what got in the way?
> It takes about 15 minutes.
>
> Install (needs Node.js 22+ and Google Chrome):
> - Claude Desktop: download `rendertrail.mcpb` from https://github.com/cfl777/rendertrail/releases/latest and open it.
> - Claude Code: `claude mcp add --scope user rendertrail -- npx -y rendertrail`
>
> Then ask Claude about a component that feels slow, for example "Why is typing in this search box
> laggy?". No component handy? Use the example: `npx degit cfl777/rendertrail/examples/laggy-search laggy-search`.
>
> Everything runs on your machine. The recorded page has no network access, and nothing is sent
> anywhere: there is no telemetry unless you turn it on, and even then the counts stay on your computer.
>
> When you're done, reply with your answers to the five questions below (a few words each is fine),
> or open an issue at https://github.com/cfl777/rendertrail/issues with "Beta:" in the title.
>
> 1. How long from install to your first answer? Where did you get stuck?
> 2. Which component did you try, and was the answer right? (You don't need to share code.)
> 3. Did you understand the answer without help? Which words or numbers were unclear?
> 4. Did you try a fix? Did the check after the fix convince you?
> 5. Would you use it again? On what?
>
> Thanks!

## Tracking (one row per person)

| Name | Host (Desktop / Code) | OS | Minutes to first answer | Own code or example | Answer right? | Stuck at | Top complaint |
|---|---|---|---|---|---|---|---|
| | | | | | | | |

## Afterwards

- Group the complaints. A complaint from 3 or more people is a top-3 candidate; one person once is a note.
- Check "Minutes to first answer": Phase 4 is done when strangers get a result in under 5 minutes.
- Bring the top 3 back here as issues; each fix goes through the usual PR, and a wrong answer gets a
  fixture or a real-code case first.
- A component Rendertrail couldn't record (an error message instead of an answer) is worth a
  real-code case: ask for a cut-down copy only if the person offers it.
