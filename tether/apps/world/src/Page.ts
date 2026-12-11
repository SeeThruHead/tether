import { Array, DateTime, Effect, Layer, String } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { type ChatMessage, type Comment, type State, World } from "./World.ts"

const escape = (text: string): string =>
  String.replaceAll(
    '"',
    "&quot;"
  )(String.replaceAll(">", "&gt;")(String.replaceAll("<", "&lt;")(String.replaceAll("&", "&amp;")(text))))

const time = (at: number): string =>
  DateTime.formatLocal(DateTime.makeUnsafe(at), {
    locale: "en-GB",
    timeZone: "America/Toronto",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  })

const comments = (list: ReadonlyArray<Comment>): string =>
  Array.join(
    Array.map(
      list,
      (comment) =>
        `<div class="c"><b>${escape(comment.author)}</b> <span class="t">${time(comment.at)}</span><pre>${escape(comment.body)}</pre></div>`
    ),
    ""
  )

const chat = (messages: ReadonlyArray<ChatMessage>): string =>
  orElse(
    Array.join(
      Array.map(
        messages,
        (message) =>
          `<div class="c${message.thread === undefined ? "" : " reply"}"><b>${escape(message.author)}</b> <span class="t">${escape(channelName(message.channel))} · ${time(message.at)} ${message.reactions.length > 0 ? `:${Array.join(message.reactions, ": :")}:` : ""}</span><pre>${escape(message.text)}</pre></div>`
      ),
      ""
    ),
    "<p class=t>nothing yet</p>"
  )

const orElse = (html: string, empty: string): string => (html === "" ? empty : html)

const channelName = (channel: string): string =>
  ({ C0ENG: "#eng", C0SUP: "#support", C0PROD: "#product", "4242": "#general" })[channel] ?? channel

const fire = (kind: string, label: string, extra = "") =>
  `<form method="post" action="/scenarios/${kind}" target="sink">${extra}<button>${label}</button></form>`

const render = (
  state: State
): string => `<!doctype html><html><head><meta charset="utf-8"><title>tether fake world</title>
<style>
body{margin:0;padding:24px;font:14px/1.5 -apple-system,sans-serif;color:#1f2328;background:#f6f8fa}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:0 0 8px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(440px,1fr));gap:14px;margin-top:14px}
section{background:#fff;border:1px solid #d0d7de;border-radius:8px;padding:12px 14px;max-height:520px;overflow:auto}
pre{white-space:pre-wrap;margin:2px 0 0;font:13px ui-monospace,Menlo,monospace;background:#f6f8fa;padding:6px 8px;border-radius:6px}
.c{margin:8px 0}.reply{margin-left:22px;border-left:3px solid #0969da;padding-left:8px}.t{color:#57606a;font-size:12px}
.tag{display:inline-block;background:#ddf4ff;color:#0550ae;border-radius:10px;padding:0 8px;margin-right:4px;font-size:12px}
form{display:inline}button{margin:0 6px 6px 0;padding:5px 10px;border:1px solid #d0d7de;border-radius:6px;background:#fff;cursor:pointer}
.ev{font:12.5px ui-monospace,Menlo,monospace}.to{color:#8250df}.from{color:#1a7f37}
iframe{display:none}
</style></head><body>
<h1>tether fake world</h1>
<div class="t">Fake GitHub, Slack, Discord, Jira and Intercom. Each button seeds the service and sends tether its webhook; tether's answers come back through each service's API. <a href="">Reload</a> to see new replies. Runs: <a href="http://localhost:7700/console">tether console</a>. Help center: <a href="/helpcenter/search?q=proration">search</a>. Code: <a href="https://gitea.sthloc.vip/sth/acme-billing">sth/acme-billing</a>.</div>
<div style="margin-top:10px">
<b>Slack</b>
${fire("slack-mention", "#eng: make a PR (proration days)", '<input type="hidden" name="channel" value="C0ENG">')}
${fire("slack-mention", "#support: PSA (12-seat invoice)", '<input type="hidden" name="channel" value="C0SUP">')}
${fire("slack-mention", "#product: PM asks about upgrades", '<input type="hidden" name="channel" value="C0PROD">')}
${fire("slack-reply", "#product: reply in thread", '<input type="hidden" name="channel" value="C0PROD">')}
${fire("slack-reply", "#support: reply in thread", '<input type="hidden" name="channel" value="C0SUP">')}
<br><b>Discord</b>
${fire("discord-mention", "mention @tether")}
${fire("discord-reply", "reply")}
<b>Intercom</b>
${fire("intercom-conversation", "customer asks (help center only)")}
${fire("intercom-reply", "customer replies")}
<br><b>Jira</b>
${fire("jira-issue", "file the February proration bug")}
<b>GitHub</b>
${fire("github-pr", "open PR (money in cents)", '<input type="hidden" name="branch" value="fix/money-in-cents">')}
${fire("github-pr", "open PR (docs)", '<input type="hidden" name="branch" value="docs/usage">')}
${fire("reset", "Reset world")}
</div>
<iframe name="sink"></iframe>
<div class="grid">
<section><h2>GitHub · acme/shop pull requests</h2>${orElse(
  Array.join(
    Array.flatMap(state.repos, (repo) =>
      Array.map(
        repo.pulls,
        (pull) =>
          `<div class="c"><b>#${pull.number} ${escape(pull.title)}</b> <span class="t">${escape(pull.head.ref)}</span><div>${Array.join(
            Array.map(pull.labels, (label) => `<span class="tag">${escape(label)}</span>`),
            ""
          )}</div>${comments(pull.comments)}</div>`
      )
    ),
    ""
  ),
  "<p class=t>no pull requests yet</p>"
)}</section>
<section><h2>Slack · #eng, #support, #product</h2>${chat(state.slack)}</section>
<section><h2>Discord · #general</h2>${chat(state.discord)}</section>
<section><h2>Jira · SHOP</h2>${orElse(
  Array.join(
    Array.map(
      state.issues,
      (issue) =>
        `<div class="c"><b>${issue.key} ${escape(issue.summary)}</b><div class="t">${escape(issue.status)} · priority ${escape(issue.priority)} · ${escape(issue.reporter)}</div><div>${Array.join(
          Array.map(issue.labels, (label) => `<span class="tag">${escape(label)}</span>`),
          ""
        )}</div><pre>${escape(issue.description)}</pre>${comments(issue.comments)}</div>`
    ),
    ""
  ),
  "<p class=t>no issues yet</p>"
)}</section>
<section><h2>Intercom · inbox</h2>${orElse(
  Array.join(
    Array.map(
      state.conversations,
      (conversation) =>
        `<div class="c"><b>${escape(conversation.customer)}</b> <span class="t">${escape(conversation.state)}</span>${comments(conversation.parts)}</div>`
    ),
    ""
  ),
  "<p class=t>no conversations yet</p>"
)}</section>
<section><h2>Event log</h2>${orElse(
  Array.join(
    Array.map(
      Array.reverse(state.events),
      (event) =>
        `<div class="ev"><span class="t">${time(event.at)}</span> <span class="${event.direction === "to tether" ? "to" : event.direction === "from tether" ? "from" : ""}">${escape(event.service)} ${escape(event.direction)}</span> ${escape(event.summary)}</div>`
    ),
    ""
  ),
  "<p class=t>nothing yet</p>"
)}</section>
</div></body></html>`

export const Page = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    "/",
    Effect.gen(function* () {
      const state = yield* (yield* World).state

      return HttpServerResponse.html(render(state))
    })
  ),
  HttpRouter.add(
    "GET",
    "/state",
    Effect.gen(function* () {
      const world = yield* World
      const state = yield* world.state

      return HttpServerResponse.jsonUnsafe(state)
    })
  )
)
