<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/hero-dark.svg">
  <img alt="GooseOS: your semester, on one home screen" src=".github/readme/hero-light.svg" width="100%">
</picture>

<br><br>

<a href="https://github.com/fwr3d/gooseos/releases/latest/download/GooseOS-Setup.exe"><img alt="Download for Windows" src="https://img.shields.io/badge/Download_for_Windows-121214?style=for-the-badge&logo=windows&logoColor=white"></a>
&nbsp;
<a href="https://gooseos-theta.vercel.app"><img alt="Website" src="https://img.shields.io/badge/Website-7d55d0?style=for-the-badge&logo=vercel&logoColor=white"></a>

<br>

<img alt="Latest release" src="https://img.shields.io/github/v/release/fwr3d/gooseos?style=flat-square&color=2f62e8&label=release">
<img alt="Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-2f62e8?style=flat-square">
<img alt="Vanilla JS" src="https://img.shields.io/badge/vanilla-JS-e8582a?style=flat-square&logo=javascript&logoColor=white">
<img alt="No build step" src="https://img.shields.io/badge/build_step-none-23915a?style=flat-square">
<img alt="Offline first" src="https://img.shields.io/badge/offline-first-23915a?style=flat-square">
<img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-7d55d0?style=flat-square&logo=tauri&logoColor=white">
<img alt="Supabase" src="https://img.shields.io/badge/sync-Supabase-121214?style=flat-square&logo=supabase&logoColor=3ecf8e">

<br>

**[Apps](#-fourteen-apps-one-home-screen)** · **[How they connect](#-the-apps-talk-to-each-other)** · **[Under the hood](#-under-the-hood)** · **[Run it yourself](#-run-it-yourself)**

</div>

<br>

> College runs on seven websites, three calendars, a notes app and a budget you keep in your head.
> **GooseOS puts all of it on one home screen**, with small apps that already know your classes, your deadlines and your week.

<br>

## ✦ Why it's different

<table>
<tr>
<td width="33%" valign="top">

### 🧩 Apps that talk
Scan a syllabus once and the due dates land in **Deadlines**, the no-class days in **Schedule**, the grading weights in **Grades** and the class topics in your exam plans. Nothing gets typed twice.

</td>
<td width="33%" valign="top">

### ⚡ Instant and offline
Everything lives on your device first, so every screen opens immediately, with or without Wi-Fi. When you're online it quietly syncs between your laptop and your phone.

</td>
<td width="33%" valign="top">

### 🪶 Tiny on purpose
A **1 MB** Windows installer. No framework, no bundler, no build step: plain HTML, CSS and JavaScript modules, about 19,000 lines of it.

</td>
</tr>
<tr>
<td valign="top">

### 🎯 Plans that move
Milestones breaks an exam into one study step per unit and spreads the steps over your free evenings, after your last class. Miss one and it rolls forward on its own.

</td>
<td valign="top">

### 🔔 Reminders that nag
Reminders get more frequent as a due time gets closer, and they don't stop until it's done. They stay quiet while you're in class and overnight.

</td>
<td valign="top">

### 🔒 Your data stays yours
Syllabus scanning runs on your device. Wallet needs no bank login. Sync is one table, protected by row-level security.

</td>
</tr>
</table>

<br>

## ◐ Fourteen apps, one home screen

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/readme/apps-dark.svg">
  <img alt="All fourteen GooseOS apps" src=".github/readme/apps-light.svg" width="100%">
</picture>

<br>

| | App | What it does |
|:-:|---|---|
| <img src=".github/readme/icons/today.svg" width="40"> | **Today** | Your day on one screen: classes, what's due, anything overdue. After 8 PM it shows tomorrow. |
| <img src=".github/readme/icons/deadlines.svg" width="40"> | **Deadlines** | Every due date in one list. Brightspace syncs in automatically, and quick add understands `cs proj 3 due fri 11:59`. |
| <img src=".github/readme/icons/milestones.svg" width="40"> | **Milestones** | Breaks exams, papers and projects into dated steps, with notes, study guides and a practice quiz built in. |
| <img src=".github/readme/icons/syllabus.svg" width="40"> | **Syllabus Scanner** | Paste a syllabus or drop in the PDF. It finds exams, homework, breaks, grading weights and topics. |
| <img src=".github/readme/icons/schedule.svg" width="40"> | **Schedule** | Your weekly classes, labs and PSOs, with a now/next widget and a page per class for quick notes. |
| <img src=".github/readme/icons/whiteboard.svg" width="40"> | **Whiteboard** | Pen, shapes, slides and diagram blocks, and a page per lecture. Open it during class and you land on today's page. |
| <img src=".github/readme/icons/reminders.svg" width="40"> | **Reminders** | Nags that get louder as things come due: chill, normal or relentless, per list. |
| <img src=".github/readme/icons/wallet.svg" width="40"> | **Wallet** | A hand-logged allowance that tells you what's safe to spend today and this week. |
| <img src=".github/readme/icons/reset.svg" width="40"> | **Weekly Reset** | A five-minute Sunday checklist: what's due, what's behind, three must-dos and a note to Monday-you. |
| <img src=".github/readme/icons/grades.svg" width="40"> | **Grades** | Your current grade in every class and what you need on the rest for an A, B or C. |
| <img src=".github/readme/icons/transfer.svg" width="40"> | **Transfer** | Drop a file on your laptop and it's on your phone a few seconds later. |
| <img src=".github/readme/icons/pdf.svg" width="40"> | **PDF** | Write on a worksheet and save a filled-in copy, ready to turn in. |
| <img src=".github/readme/icons/code.svg" width="40"> | **Code** | Python right in the app, with data files, tables and matplotlib charts. |
| <img src=".github/readme/icons/prompts.svg" width="40"> | **Prompts** | AI prompts that already know your class, topics and weak spots. The answer comes back as a study guide or a practice quiz. |

<br>

## ⇄ The apps talk to each other

```mermaid
flowchart LR
    subgraph IN ["① Bring it in"]
        SY["📄 Syllabus"]
        BS["🔗 Brightspace"]
        TR["⇆ Transfer"]
    end
    subgraph PLAN ["② Plan it"]
        DL["⏰ Deadlines"]
        SC["📅 Schedule"]
        MS["🚩 Milestones"]
        GR["📊 Grades"]
    end
    subgraph DO ["③ Get it done"]
        TD["☀️ Today"]
        RM["🔔 Reminders"]
        PR["✦ Prompts"]
        WB["🖊️ Whiteboard"]
    end
    SY --> DL & SC & GR & MS
    BS --> DL
    TR --> MS
    DL --> MS
    DL & MS --> TD & RM
    MS <--> PR
    MS --> WB
```

<sub>Every dated thing (deadlines, study steps, Sunday must-dos) flows into one shared agenda, which is how Today and Reminders always agree.</sub>

<br>

## ⚙ Under the hood

<table>
<tr><td><b>Front end</b></td><td>Plain HTML, CSS and JavaScript modules. No framework, no bundler, no build step.</td></tr>
<tr><td><b>Storage</b></td><td>IndexedDB on the device, so every read is instant and works offline.</td></tr>
<tr><td><b>Sync</b></td><td>Supabase: one <code>items</code> table with row-level security. Newest write wins, and the server stamps the time so a wrong device clock can't win.</td></tr>
<tr><td><b>Desktop</b></td><td>A Tauri 2 shell that loads the live site, so every web deploy reaches the Windows app right away.</td></tr>
<tr><td><b>Hosting</b></td><td>Vercel: static files plus two small functions, a calendar feed for your phone and a Brightspace calendar proxy.</td></tr>
<tr><td><b>Offline</b></td><td>A service worker caches the whole app.</td></tr>
<tr><td><b>In the app</b></td><td>pdf.js for reading PDFs, Pyodide for running Python, and hand-written renderers for math, tables and live function graphs.</td></tr>
</table>

<br>

<div align="center">

| 14 apps | ~19k lines | 1 MB installer | 0 build steps | 1 database table |
|:-:|:-:|:-:|:-:|:-:|

</div>

<br>

<details>
<summary><b>📁 Project map</b></summary>

<br>

```
gooseos/
├── index.html            download page
├── app.html              the app shell
├── css/styles.css        home screen and shared look
├── js/
│   ├── main.js           boot, routing (#app/arg), home wiring
│   ├── home.js           home pages, icons, widgets
│   ├── store.js          IndexedDB: list / get / put / remove
│   ├── sync.js           sign-in and Supabase sync
│   ├── agenda.js         dated items from every app
│   ├── icons.js          app icons + solid two-tone UI icons
│   └── apps/
│       ├── index.js      the app registry and app contract
│       ├── kit.js        shared app UI
│       └── <app>/        one folder per app: <app>.js + <app>.css
├── api/                  Vercel functions (calendar feed, ICS proxy)
├── supabase/schema.sql   the one table, plus row-level security
├── desktop/              Tauri 2 shell and installer
└── sw.js                 offline cache
```

</details>

<details>
<summary><b>🧱 Adding an app</b></summary>

<br>

Every app is one folder that exports a small object, and the shell takes care of the rest:

```js
export default {
  id: "wallet", name: "Wallet", icon: "wallet",
  mount(el, ctx) { /* draw into el */ },
  show(arg) { /* opened at #wallet/arg */ },
  widget(el, ctx) { /* optional home-screen widget */ },
  agenda() { /* optional dated items for Today and Reminders */ },
};
```

Add it to `js/apps/index.js` and it shows up on the home screen.

</details>

<br>

## ▶ Run it yourself

```bash
git clone https://github.com/fwr3d/gooseos.git
cd gooseos
node scripts/serve.mjs 5173
```

Then open **http://localhost:5173/app.html**. There's nothing to install and nothing to build.

**Windows app:**

```bash
cd desktop
npm install
npm run build      # → desktop/release/GooseOS-Setup.exe
```

<br>

<div align="center">

<sub>Built by a college student, for getting through college.</sub>

</div>
