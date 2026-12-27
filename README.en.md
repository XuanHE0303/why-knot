<img src="docs/why-knot.svg" width="132" align="right" alt="Why Knot?">

# 织否 · Why Knot?

**A reading workspace for long AI conversations, inspired by a spiderweb.**

[Project homepage](https://xuanhe0303.github.io/why-knot/) · [Try the demo](https://xuanhe0303.github.io/why-knot/app/?demo=1) · [Download ZIP](https://github.com/XuanHE0303/why-knot/archive/refs/heads/main.zip)

[中文](README.md) · [User guide in Chinese](app/使用说明.md) · [Research protocol in Chinese](docs/实验手册.md)

> Halfway through an answer, you think of a good question. Ask it now or finish reading?

Leave the question beside the sentence that sparked it. Keep reading, then come back to explore several directions at once. Each branch keeps its starting point, so tomorrow you can retrace how one question led to the next.

## One passage, two questions

Imagine a robot facing two pens. Someone asks for “the pen.” The assistant suggests pointing to one and waiting for a nod. You make a note. *What if the person can’t see the gesture?*

One branch explores sound as a way to confirm intent. Another asks how to compare the two signals in a study. You can link the original passage to a note in a separate conversation about accessibility, then return to where you left off.

## How the web works

- **Mark the passage.** Highlight a sentence and add a note. Hover over a margin marker to see your thought in context.
- **Branch from the same sentence.** Save questions as drafts or ask them in parallel. Each branch has its own context and, where supported, reasoning effort.
- **Connect conversations.** Link two excerpts by hand or review suggested connections with supporting quotes. You decide which links to keep.
- **Return or export.** The local workspace remembers reading positions and manually placed nodes. Export a branch, a whole web or all conversations as Markdown.

Mint marks a highlight, lavender a note and apricot a follow-up branch, including a saved draft. A purple pencil marks branches that also have a note.

## Try it

Open the demo from the project homepage or open `app/index.html` from the unpacked source archive. No sign-in is needed. Reloading resets the demo. The current interface is in Chinese.

To save your own work, install [Node.js 24](https://nodejs.org/), unpack the source archive and run the following command from its root directory.

```sh
node start.mjs
```

Open the [local workspace](http://127.0.0.1:8743/) or the [robot example](http://127.0.0.1:8743/?topic=robotics). Keep the terminal open. Press Control + C to stop the server. You can paste text and annotate it offline.

On macOS 13 or later, with Xcode Command Line Tools installed, run `/bin/zsh app/desktop/build.command` to build a locally signed app and the PDF and Office text extractor.

### Model settings

| Option | How it works |
| --- | --- |
| ChatGPT | Choose **Continue with ChatGPT** and authorize an eligible account. Plan usage depends on account and workspace permissions. This does not import ChatGPT history. [OpenAI guide](https://developers.openai.com/siwc/token-sharing-open-source) |
| DeepSeek | Enter your own [API key](https://platform.deepseek.com/api_keys). [API usage is billed separately](https://api-docs.deepseek.com/quick_start/pricing). This adapter accepts text and extracted documents. It does not support images or model web search. |
| WorkBuddy or another assistant | Copy a question and paste the answer back, or export Markdown. WorkBuddy sign-in is not integrated. |

Conversations stay in the current browser profile. Switching accounts leaves earlier records visible. Continuing a conversation sends the question, attached materials, branch context and part of the recent history to the selected provider. The local service holds API keys and access tokens in memory. Use separate OS accounts and browser profiles on shared machines.

## Research question

A day later, can readers reconstruct their reasoning, recall their own associations and find the passages that support a claim? This prototype is designed to compare those outcomes with linear note-taking. The study can run entirely offline.

There is no automatic study data collection. Participants can preview and export just the counts, without passages, account details or timestamps. Full Markdown and backup exports may include private content.

## Why the name?

织否 sounds like 知否, “do you know?” In English, *Why Knot?* sounds like *Why not?* When a sentence makes you pause, why not tie a knot there?
