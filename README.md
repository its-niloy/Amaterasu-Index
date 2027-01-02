<div align="center">

<img src="docs/assets/banner.png" alt="Amaterasu Index: your Google Drive, lit up at the edge" width="100%">

Browse · Stream · Share: one Cloudflare Worker, no server to babysit.

<p align="center">
  <a href="#"><img src="https://img.shields.io/badge/Version-0.2.0-F05A28?style=for-the-badge&logo=rocket&logoColor=white" alt="Version 0.2.0"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-FF8C00?style=for-the-badge" alt="AGPL-3.0 license"></a>
  <a href="#"><img src="https://img.shields.io/badge/Runs_On-Cloudflare_Workers-F38020?style=for-the-badge&logo=cloudflare&logoColor=white" alt="Runs on Cloudflare Workers"></a>
  <br>
  <a href="#"><img src="https://img.shields.io/badge/UI-Svelte_5-FF3E00?style=for-the-badge&logo=svelte&logoColor=white" alt="Svelte 5"></a>
  <a href="#"><img src="https://img.shields.io/badge/API-Hono-E36002?style=for-the-badge&logo=hono&logoColor=white" alt="Hono"></a>
  <a href="#"><img src="https://img.shields.io/badge/Written_In-TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript"></a>
  <a href="#"><img src="https://img.shields.io/badge/Storage-Google_Drive-1FA463?style=for-the-badge&logo=googledrive&logoColor=white" alt="Google Drive"></a>
</p>

<p align="center">
  <a href="https://amaterasu-index-generator.vercel.app"><img src="docs/assets/button-generator.png" alt="Open the Generator: build your worker.js, free, no install" width="380"></a>
  <br>
  <sub>👆 <b>Start here.</b> Build your <code>worker.js</code> in the browser, paste it into Cloudflare, done.</sub>
</p>

**[🪄 Generator](https://amaterasu-index-generator.vercel.app)** • **[🚀 Deploy](#deployment)** • **[🔧 Configuration](#configuration-reference)** • **[❓ FAQ](#faq--troubleshooting)**

</div>

---

<a id="table-of-contents"></a>
## 📑 Table of Contents

- [🔮 Overview](#overview)
- [💎 Features](#features)
- [🧬 Architecture](#architecture)
- [⚙ Prerequisites](#prerequisites)
- [🚀 Deployment](#deployment)
  - [Step 1: Connect Google](#step-1-connect-google)
  - [Step 2: Build your Worker](#step-2-build-your-worker)
  - [Step 3: Go live](#step-3-go-live)
- [🔧 Configuration Reference](#configuration-reference)
- [🧭 Using Your Index](#using-your-index)
- [🛡 Security & Privacy](#security--privacy)
- [📐 Limits & Behaviour](#limits--behaviour)
- [🧪 Local Development](#local-development)
- [❓ FAQ & Troubleshooting](#faq--troubleshooting)
- [📜 License](#license)

---

<a id="overview"></a>
## 🔮 Overview

**Amaterasu Index** turns a Google Drive (or several) into a fast, beautiful website that anyone can browse, without giving anyone access to your Google account.

It runs as a single **Cloudflare Worker**. There's no VPS, no container and no database to run (one optional page, [Activity history](#activity-history), can use Cloudflare's free one). Your files stay in Google Drive; the Worker fetches them on demand, streams downloads, and keeps your Google credentials on the server side where visitors can never see them.

Use it to:

- 📚 **Share a library**: course material, datasets, wallpapers, a band's recordings.
- 🏢 **Publish team files**: point it at a shared drive and give colleagues a clean read-only window.
- 🔒 **Run a private archive**: visitor accounts or "Continue with Google" for exactly the people you choose.
- 🗂 **Manage Drive from anywhere**: sign in as admin to upload, rename, move and trash files.

> [!IMPORTANT]
> You don't need to install anything to deploy it. The **[generator](#method-a-the-generator--recommended)** builds a ready-to-paste `worker.js` in your browser. Paste it into the Cloudflare dashboard, press Deploy, and you're live.

The interface uses the **Amaterasu** design system: Mona Sans type, the Blackflare mark and a calm, inked dark theme (with a light mode one click away).

---

<a id="features"></a>
## 💎 Features

<table align="center">
<tr>
<td width="50%" valign="top">

<h3>🗂 An explorer that feels native</h3>
<p>List and grid views, sorting, folder sizes, instant search suggestions, <b>Ctrl+F</b> to search, multi-select, favourites, and previews for video, audio, images, PDFs, Office files, text and Markdown.</p>

</td>
<td width="50%" valign="top">

<h3>🌐 Many drives, one index</h3>
<p>Show My Drive, shared drives and folders side by side, then search them all at once. Connect with your Google account or a <b>service account</b>.</p>

</td>
</tr>
<tr>
<td width="50%" valign="top">

<h3>🔐 Private when you want it</h3>
<p>Public by default. Flip one switch for a sign-in page with visitor accounts, <b>Continue with Google</b> for chosen emails or whole domains, and protected file links.</p>

</td>
<td width="50%" valign="top">

<h3>🛠 An admin workshop</h3>
<p>Resumable uploads (up to six files at a time, in parts of up to 95 MiB), new folders, rename, move and trash, all inside your chosen folder and nowhere else.</p>

</td>
</tr>
</table>

### Full Feature List

| Category | Features |
|---|---|
| **🧭 Browsing** | List and grid views · sort by name, size or date · folder sizes · breadcrumbs · per-row action menu on phones · "Download links" export for a whole folder · favourites and **Continue watching** on the home page (kept in the visitor's browser) · **Recently added** · Drive shortcuts · installs as an app |
| **🔍 Search** | Live suggestions as you type · filters like `type:video`, `size:>100MB` and `after:2026-01` · search inside documents · date filter and sorting · past searches · subfolder search · optional search across every drive at once |
| **👀 Previews** | Video and audio players that keep playing while you browse · Word, Excel and PowerPoint, drawn in the browser · images · PDFs · text and Markdown (active HTML disabled) · Google Docs, Sheets and Slides as Office or PDF downloads |
| **📥 Downloads** | Streamed through the Worker · resumable (range requests) · multi-select download · optional separate download domain with expiring signed links · video or audio downloads can be turned off |
| **📤 Admin tools** | Resumable chunked uploads · upload from a link · guest links with an end date and password · **Activity history** of sign-ins, downloads and changes (needs a free D1 database) · create folders · rename · move · trash with **Undo** and a **Trash** page to restore from for 30 days, or to empty · works only with full Drive access · **Storage map** of what takes up space (read-only indexes too) |
| **👥 Access** | Public or private · any number of visitor accounts · Google sign-in for emails or `@domains` · Google accounts as admins · session length from 8 hours to 90 days · optional read-only WebDAV for TVs, VLC and Kodi |
| **🎨 Look** | Dark, light or match-device default · seven accent tints · hide sizes, dates or storage · show a folder's `README.md` · custom footer and "Request access" link |
| **☁ Deployment** | One paste-in `worker.js` from the generator · or Wrangler · or GitHub Actions on every push · no database, no server |
| **🧾 Operations** | Debug logs to the Cloudflare dashboard · request budgets that keep Workers Free plans happy · settings overridable from Cloudflare Variables without regenerating |

---

<a id="architecture"></a>
## 🧬 Architecture

```mermaid
graph TD
    V[👤 Visitor's browser] -->|pages & assets| W[⚡ Amaterasu Index Worker]
    V -->|/api · /raw · /thumb| W
    W -->|OAuth or service-account token| G[🔑 Google OAuth]
    W -->|list · search · stream · upload| D[🗂 Google Drive API]
    V -.->|optional signed download links| W2[⚡ Second Worker<br/>download domain]
    W2 --> D
    GEN[🪄 Generator<br/>static site] -.->|builds worker.js in the browser| V

    style W fill:#F05A28,color:#fff,stroke:#F05A28
    style W2 fill:#FF8C00,color:#fff,stroke:#FF8C00
    style D fill:#1FA463,color:#fff,stroke:#1FA463
    style G fill:#2496ED,color:#fff,stroke:#2496ED
    style GEN fill:#9370DB,color:#fff,stroke:#9370DB
```

Everything that touches Google happens inside the Worker. The browser only ever talks to your own site.

### Technology Stack

| Layer | Built with |
|---|---|
| Runtime | Cloudflare Workers + Workers Static Assets |
| API | [Hono](https://hono.dev), strictly typed TypeScript |
| Interface | [Svelte 5](https://svelte.dev) + Vite, [Lucide](https://lucide.dev) icons, Mona Sans |
| Design system | [Amaterasu](https://github.com/its-niloy/Amaterasu) tokens, components and Blackflare mark |
| Generator | Static Svelte site (deployable on Vercel) that bundles the whole app into one file |
| Tooling | Node 24+, Wrangler, svelte-check, Node's test runner |

---

<a id="prerequisites"></a>
## ⚙ Prerequisites

| You need | Where to get it | Notes |
|---|---|---|
| A Cloudflare account | [dash.cloudflare.com](https://dash.cloudflare.com/sign-up) | The free plan works. |
| A Google account | You probably have one | Personal Gmail or Google Workspace. |
| A Google Cloud project | [console.cloud.google.com](https://console.cloud.google.com/projectcreate) | Free. Used only to create your own OAuth client or service account. |
| Node 24+ *(CLI method only)* | [nodejs.org](https://nodejs.org) | Not needed if you use the generator. |

---

<a id="deployment"></a>
## 🚀 Deployment

<a id="step-1-connect-google"></a>
### Step 1: Connect Google

Pick **one** way for the index to reach your files.

#### 🙋 Option 1: Your Google account (most people)

1. In [Google Cloud Console](https://console.cloud.google.com/projectcreate), create a project and enable the **[Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com)**.
2. In **[Google Auth Platform](https://console.cloud.google.com/auth/overview)**, set up the consent screen for **External** users, then choose **Publish app** under *Audience*.
3. Under **Clients**, create a **Web application** client. Add a redirect URI:
   - `https://<your-generator>/oauth/callback.html` for one-click sign-in in the generator, **or**
   - `http://localhost` for copy-and-paste sign-in.
4. Keep the **client ID** and **client secret** handy.

> [!WARNING]
> If the app stays in **Testing**, Google expires its refresh tokens after **7 days** and your index stops loading. Publishing the app (step 2) avoids this. You don't need Google's verification for your own use.

#### 🤖 Option 2: A service account (shared drives and teams)

1. In the same project, open **[IAM & Admin → Service Accounts](https://console.cloud.google.com/iam-admin/serviceaccounts)** and create one. It needs no roles.
2. **Keys → Add key → Create new key → JSON** downloads the key file.
3. In Google Drive, **share** each folder or shared drive with the service account's email address: *Viewer* for read-only, *Content manager* or *Editor* for uploads.

> [!TIP]
> Want admins to upload, rename and delete? Choose **Full access** in the generator (or authorize the `https://www.googleapis.com/auth/drive` scope and set `DRIVE_SCOPE=drive`). Read-only is the default and the safest choice.

<a id="step-2-build-your-worker"></a>
### Step 2: Build your Worker

<a id="method-a-the-generator--recommended"></a>
#### Method A: The Generator ⭐ (Recommended)

The generator is a one-page site that asks friendly questions and hands you a finished `worker.js`. It runs **entirely in your browser**: your keys go only to Google, its security policy blocks every other connection, and closing the tab forgets everything.

<p align="center">
  <a href="https://amaterasu-index-generator.vercel.app"><img src="docs/assets/button-generator.png" alt="Open the Generator" width="320"></a>
</p>

1. **[🪄 Open the Generator](https://amaterasu-index-generator.vercel.app)** (or host your own in two clicks, see below).
2. Work through the six sections: **Connect Google Drive → Drives → Appearance → Access → Downloads & advanced → Generate & deploy**.
3. Click **Download worker.js**.

<details>
<summary><b>🪄 Host the generator yourself on Vercel</b></summary>
<br>

1. Import this repository in Vercel.
2. Set **Root Directory** to `generator`.
3. *(Recommended for public sites)* Add the environment variable `GENERATOR_SOURCE_URL` with your repository's `https://` address, so the footer links to the source as AGPL-3.0 asks.
4. Deploy. [`generator/vercel.json`](generator/vercel.json) handles the build and security headers.

To try it locally:

```bash
cd generator
npm run setup   # installs the main project's dependencies
npm run dev     # opens on http://127.0.0.1:5174
```

Full details: [generator/README.md](generator/README.md).

</details>

#### Method B: Wrangler CLI

```bash
# Install dependencies (Node 24+)
npm ci

# Choose your Worker name, DRIVE_ID, ROOT_LABEL and SITE_NAME
#   → edit wrangler.jsonc

# Store secrets (each command prompts for the value)
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put GOOGLE_REFRESH_TOKEN
npx wrangler secret put ADMIN_PASSWORD        # optional: turns on admin sign-in

# Check everything, then deploy
npm run check
npm test
npm run build
npx wrangler deploy --dry-run
npm run deploy
```

- **`npm run deploy`**: builds the interface, then runs `wrangler deploy`.
- **`DRIVE_ID`**: a folder ID, a shared drive ID, or `root`. Older setups using `DRIVE_ROOT_ID` should rename it.
- Add any [optional settings](#configuration-reference) as Variables or Secrets. Variables added in the dashboard survive each deploy; a name that is also listed under `vars` in `wrangler.jsonc` goes back to the value there.

#### Method C: GitHub Actions

Every push to `main` is checked (bindings, Svelte/TypeScript, tests, build, dry run) and then deployed. Pull requests are verified without deploying.

1. Add repository secrets **`CLOUDFLARE_API_TOKEN`** and **`CLOUDFLARE_ACCOUNT_ID`**.
2. Set the Google and admin secrets on the Worker (Method B's `wrangler secret put` commands, or the dashboard).
3. Push to `main`.

<a id="step-3-go-live"></a>
### Step 3: Go live

For **Method A**:

1. In the **[Cloudflare dashboard](https://dash.cloudflare.com/?to=/:account/workers-and-pages/create)**, go to **Workers & Pages → Create → Start with Hello World**. Name it and click **Deploy**.
2. Click **Edit code**, replace everything in `worker.js` with your generated file, and click **Deploy**.
3. Open the `*.workers.dev` address. 🎉

> [!NOTE]
> - **Changing settings later:** generate again and paste over the old code. Anything you set under **Settings → Variables and Secrets** overrides the values inside the file, so you can rotate a password without regenerating.
> - **Using Google sign-in for visitors:** add `https://<your-worker>/api/auth/google/callback` as a redirect URI on the OAuth client.
> - **Using a download domain:** deploy the same `worker.js` to a second Worker and attach the domain under **Settings → Domains & Routes**.

---

<a id="configuration-reference"></a>
## 🔧 Configuration Reference

Every setting is a Worker Variable (or Secret). The generator fills them in for you. Everything except the Google credentials is optional; unset values keep their defaults. Store anything marked 🔒 as a **Secret**.

### 1. Google connection (one of these is required)

| Variable | Type | Default | Description |
|---|---|---|---|
| `GOOGLE_CLIENT_ID` 🔒 | text | n/a | OAuth client ID. |
| `GOOGLE_CLIENT_SECRET` 🔒 | text | n/a | OAuth client secret. |
| `GOOGLE_REFRESH_TOKEN` 🔒 | text | n/a | Refresh token from signing in with that client. |
| `GOOGLE_SERVICE_ACCOUNT` 🔒 | JSON | n/a | A service account key, used **instead of** the three above. |
| `DRIVE_SCOPE` | `readonly` \| `drive` | `readonly` | `drive` enables uploads and management, but only if Google actually granted full access. |

### 2. Drives

| Variable | Type | Default | Description |
|---|---|---|---|
| `DRIVE_ID` | ID | `root` | The folder or shared drive to show. `root` is your whole My Drive. |
| `ROOT_LABEL` | text | `My Drive` | Name of the top folder. With several drives, the name of the top level (`All drives`). |
| `DRIVES` | JSON | n/a | `[{"id":"root","name":"Main"},{"id":"0A…","name":"Team"}]` shows several drives side by side. Names must be unique. |
| `SEARCH_ALL_DRIVES` | `true` | off | The search box covers every drive and subfolder at once. |

### 3. Access

| Variable | Type | Default | Description |
|---|---|---|---|
| `ADMIN_USERNAME` | text | `admin` | Admin username. |
| `ADMIN_PASSWORD` 🔒 | text | n/a | Turns on admin password sign-in. |
| `INDEX_PUBLIC` | `true` \| `false` | public | `false` makes the index private. A value that isn't readable also makes it private, and so does a broken `INDEX_USERS`. |
| `INDEX_USERS` 🔒 | JSON | n/a | `[{"username":"ana","password":"…"}]` visitor accounts. Any account makes the index private. |
| `INDEX_USERNAME` / `INDEX_PASSWORD` 🔒 | text | `viewer` / n/a | A single visitor account (older setups). Still supported. |
| `PROTECT_FILE_LINK` | `true` | off | Direct file and thumbnail links also need a sign-in (download managers can use HTTP Basic auth). |
| `SESSION_DAYS` | number | 8 hours | How long visitors and admins stay signed in. Maximum 90. |
| `GOOGLE_LOGIN` | `true` | off | Adds **Continue with Google**. |
| `GOOGLE_LOGIN_USERS` | list | n/a | Who may browse: emails, `@domain.com`, or `*` for any verified Google account. Comma or newline separated. |
| `ADMIN_EMAILS` | list | n/a | Google accounts that sign in as administrators. |
| `LOGIN_CLIENT_ID` / `LOGIN_CLIENT_SECRET` 🔒 | text | the Drive client | A separate OAuth client for sign-in. Required when using a service account. |

### 4. Appearance

| Variable | Type | Default | Description |
|---|---|---|---|
| `SITE_NAME` | text | `Amaterasu Index` | Shown in the tab and on the sign-in page. |
| `DEFAULT_THEME` | `dark` \| `light` \| `system` | `dark` | Visitors can still switch. |
| `THEME_ACCENT` | `neutral` `blue` `violet` `rose` `amber` `green` `teal` | `neutral` | A subtle tint on panels and the sidebar. |
| `SHOW_FILE_SIZE` | `false` | shown | Hides sizes and skips folder totals (saves Drive requests). |
| `SHOW_MODIFIED` | `false` | shown | Hides modified dates. |
| `SHOW_QUOTA` | `false` | shown | Hides storage usage from visitors. Admins still see it. |
| `RENDER_README` | `false` | on | Shows a folder's `README.md` under its files. |
| `FOOTER_TEXT` / `FOOTER_LINK` | text / URL | n/a | Your name or company in the footer, optionally linked. |
| `CONTACT_LINK` | URL or email | n/a | Footer "Contact" and the sign-in page's **Request access** link. |
| `SHOW_CREDIT` | `false` | shown | Hides "Powered by Amaterasu Index". |
| `HIDE_FOOTER` | `true` | off | No footer at all. |

### 5. Downloads & advanced

| Variable | Type | Default | Description |
|---|---|---|---|
| `DISABLE_VIDEO_DOWNLOAD` | `true` | off | No download buttons for video; playback still works. Admins can always download. |
| `DISABLE_AUDIO_DOWNLOAD` | `true` | off | The same for audio. |
| `DOWNLOAD_ORIGIN` | `https://` URL | n/a | A second Worker running the same code. Download buttons use it, with signed links valid for `LINK_EXPIRY_DAYS` (7 days by default). |
| `WEBDAV` | `true` | off | Opens the index as a read-only network folder at `https://your-index/dav/`. See [Open it on a TV or in VLC](#webdav). |
| `DEBUG` | `true` | off | Writes error details to **Workers → your Worker → Logs**. Visitors never see them. |

### 6. Google Drive Index options

The same switches the original [Google Drive Index](https://gitlab.com/GoogleDriveIndex/Google-Drive-Index) offers, under their Amaterasu names.

| Variable | GDI name | Default | Description |
|---|---|---|---|
| `FILES_PAGE_SIZE` | `files_list_page_size` | `100` | Items per page in a folder (10–1000). More pages load as you scroll. |
| `SEARCH_PAGE_SIZE` | `search_result_list_page_size` | `100` | Results per page when searching a drive. |
| `FOLDER_PASSWORDS` | `enable_password_file_verify` | off | A `.password` file in a folder protects it. Its first line is the password, and it covers subfolders and files inside too. |
| `LINK_EXPIRY_DAYS` | `file_link_expiry` | `7` | How long `/download.aspx` links last. |
| `LINK_IP_LOCK` | `enable_ip_lock` | off | A `/download.aspx` link only works from the IP address it was made for. |
| `DISABLE_ANONYMOUS_DOWNLOAD` | `disable_anonymous_download` | off | On a private index, `/download.aspx` links also need a sign-in. |
| `CORS_DOWNLOADS` | `enable_cors_file_down` | off | Lets other websites fetch files (`Access-Control-Allow-Origin: *`). |
| `DIRECT_LINK_PROTECTION` | `direct_link_protection` | off | File addresses like `/0:/Folder/file.mkv` only work when opened from this site; others see a "Continue" page. `/download.aspx`, guest and `/raw` links aren't affected. |
| `BLOCKED_REGIONS` | `blocked_region` | n/a | Country codes to refuse, e.g. `CN,RU`. |
| `BLOCKED_ASNS` | `blocked_asn` | n/a | Network (ASN) numbers to refuse. |
| `RENDER_HEAD_MD` | `render_head_md` | on | Shows a folder's `HEAD.md` above its files (`false` hides it). |

`RENDER_README` (`render_readme_md`) is on by default too. `DRIVES` plays the role of GDI's `roots`.

<a id="gdi-compatibility"></a>
### Google Drive Index compatibility

Amaterasu Index answers at the same addresses as Google Drive Index, so folder and file links, bookmarks and the original front end's API calls keep working. Signed links handed out by an old deployment do not (see **Moving from Google Drive Index** below).

| Address | What you get |
|---|---|
| `/` | The first drive (`/0:/`), or a list of drives when there are several |
| `/0:/Folder/` · `/1:/Folder/` | A folder in drive 0, 1, … |
| `/0:/Folder/file.mkv` | **The file itself** (streams, supports resume). Add `?inline=true` to open it in the browser |
| `/0:/Folder/file.mkv?a=view` | The preview page |
| `/0:search?q=word` | Search a drive |
| `/download.aspx?file=…&expiry=…&mac=…` | Signed, expiring download links |
| `/findpath?id=…` · `/0:findpath?id=…` · `/?driveid=…` | Open any file or folder by its Google Drive ID |
| `POST /0:/Folder/` | Folder listing JSON: `{ nextPageToken, curPageIndex, data: { files } }`, with `page_token`, `page_index` and `password` |
| `POST /0:search` · `POST /0:id2path` · `POST /0:fallback` · `GET /0:quota` | GDI's search, ID-to-path, by-ID listing and storage APIs |
| `/logout` | Signs out |

Google Docs, Sheets and Slides download as Office files by default; add `?fmt=pdf`, `docx`, `txt`, `xlsx`, `csv` or `pptx` for another format.

> [!NOTE]
> A few GDI behaviours are deliberately **safer** here: links are signed with keys derived from your own credentials (not a shared sample key), sessions never store your password, `.password` files can't be downloaded, search results never include files outside your drives, and GDI's open `/copy` endpoint isn't offered.

#### Moving from Google Drive Index

- ✅ **Keep working:** folder and file addresses (`/0:/Folder/`, `/0:/Folder/file.ext`, `?a=view`, `?inline=true`, `?fmt=`), `/findpath`, `/?driveid=` and `.password` folders.
- ❌ **Stop working:** `/download.aspx` and `/fallback?id=` links made by the old deployment. GDI encrypts the file ID and expiry inside them with its own key, so no other index can read them. They expire within `file_link_expiry` (7 days by default) anyway; share folder or file addresses instead.
- 🔁 **Google sign-in:** the callback moves from `/google_callback` to `/api/auth/google/callback`. Add the new address to your OAuth client before switching, or sign-in fails with a redirect mismatch.
- 🆔 **File IDs:** API responses carry the real Drive file ID, where GDI encrypts it. Files still only open inside your configured drives.
- 🚫 **Not supported:** sign-up, users stored in KV, D1 or PostgreSQL (`login_database`), one session per user (`single_session`), sign-out on IP change (`ip_changed_action`), the form-based `POST /login`, `/copy`, opening files outside your drives through `/fallback`, Bootswatch themes, player choice and logo/poster settings. Move users into `INDEX_USERS` or Google sign-in.
- 🙈 **Hidden like in GDI:** Google Forms and Google Sites never appear in listings or search. Drive shortcuts appear in the index when what they point to is inside one of your drives, but not in the GDI JSON answers or WebDAV.

---

<a id="using-your-index"></a>
## 🧭 Using Your Index

### 🔍 Search like a pro

Type in the top bar for instant suggestions, or press **Enter** for the full results page with filters. **Ctrl+F** (or **⌘F**) jumps straight to the search box.

| You type | You get |
|---|---|
| `holiday` | Names containing "holiday" |
| `"summer 2024"` | That exact phrase |
| `type:video` | Only videos. Also `folder`, `image`, `audio`, `pdf`, `document` |
| `size:>100MB` | Files over 100 MiB. Also `<`, `>=`, `<=`, `=` with `B` `KB` `MB` `GB` `TB` |
| `after:2026-01-15` `before:2026-03` | Changed on or after a date, or before one. A year or a month works too |
| `report type:pdf size:<5MB` | Combine them freely |

On the results page, **Look in: Names and contents** also searches the text inside documents, PDFs and other files Google has read. Google puts the best matches first there, so those results can't be sorted.

Search covers the open folder by default. Tick **Include subfolders** to go deeper, or turn on [search across every drive](#2-drives).

### ✅ Select many, act once

Tick files in list or grid view and a toolbar appears: download them all, copy share links, or save a text file of download links. Admins with full access can also **move** or **trash** the selection. Your browser may ask to allow multiple downloads.

In file lists and the Storage map, **Ctrl-click** (or **Cmd-click** on macOS) toggles items and **Shift-click** selects a range. With admin write access, **Delete** moves the selection to Trash and **Shift+Delete** permanently deletes it after confirmation. In Trash, **Shift+Delete** applies only to selected items marked ?deleted in this index.?

### 📤 Upload (admins)

Sign in, open a folder, then **Upload files**. Up to six files go at once (three when they are large), a dropped connection is picked up again by itself, and each one can be paused or cancelled. Keep the tab open until they finish. If it closes or reloads, add the same files to the same folder within six days and they continue from where Drive left off.

**From a link:** paste an `https://` address under **Or upload from a link** and the file goes straight from that website to Drive, in parts of 32 to 95 MiB. The tab has to stay open. The website must say how big the file is; if it can't send a file in parts, the limit is 95 MiB. Links that need a sign-in there, and torrents, don't work.

### 🔗 Guest links (admins)

Open a file's preview and choose **Create guest link**, or tick one file or folder in a list and choose **Guest link**. The person you send it to can open just that item without signing in, even on a private index. Each link has a last day (up to a year) and can have its own password. Nothing is stored, so one link can't be switched off on its own: move the item to trash, or change `ADMIN_PASSWORD` to end every guest link.

<a id="webdav"></a>
### 📺 Open it on a TV or in VLC

Set `WEBDAV` to `true`, then add `https://your-index/dav/` as a WebDAV (HTTPS) folder in Kodi, VLC, Infuse or a file manager. On a private index, sign in with a visitor account or the admin name and password; "Continue with Google" can't be used there. It is read-only. Google Docs and Drive shortcuts are left out, and folders with their own password can't be opened there.

<a id="activity-history"></a>
### 🕘 Activity history (admins)

**Activity history** in the sidebar lists who did what in the index, newest first: sign-ins (and failed ones), downloads, uploads, new folders, renames, moves, copies, trash, restores, new guest links and errors. Filter it by kind, and click an item to open it. **Last 24 hours** at the top counts each kind of action by administrators, visitor accounts and guests, with the total size of downloads and uploads.

It needs somewhere to be kept, so it stays empty until you connect a free Cloudflare D1 database:

1. In the Cloudflare dashboard, open **D1 SQL database**, select **Create Database** and give it any name.
2. Open **Workers & Pages**, choose your Worker, then **Bindings → Add binding → D1 database**. Type `ACTIVITY` as the variable name and choose the database.

With Wrangler or GitHub Actions, run `npx wrangler d1 create amaterasu-activity` and fill in the `d1_databases` lines in `wrangler.jsonc` instead. A binding added only in the dashboard is removed by the next deploy. If a GitHub deploy is refused after this, give its API token the **D1 Edit** permission. Using a separate download domain? Connect the same database to that Worker too, or its downloads aren't listed.

- Recording starts when the database is connected. Entries are kept for 90 days; downloads, errors and failed sign-ins also stop at about the last 50,000 entries.
- Network (IP) addresses are never saved. Without a sign-in, a download only says "Someone not signed in".
- Playing or previewing a file isn't a download. WebDAV apps don't say which they are doing, so there both are listed. Repeats of one download within an hour are listed once, and its full size is counted even if it was stopped early. The same error is listed once a minute.
- Changes made directly in Google Drive don't appear, and neither do wrong passwords on file links opened by download managers.
- Tell your visitors if your local rules require it: signed-in names are stored next to what they download.

### 🗺 Storage map (admins)

Open **Storage map** in the sidebar to see what takes up space, like WizTree for your Drive. The scan starts by itself: folders and files are listed biggest first on top, and drawn below as boxes sized by storage. To map just one folder, open it in **Files** and use the map button next to **Refresh**.

- **Click** a box or a row to select it, then preview, download, copy its link, open its folder or move it to trash.
- **Double-click** a folder to zoom in, and use the back arrow to zoom out.
- Pick a **file type** to highlight it, or switch to **Largest files** for the top 100.
- **Stop** a long scan at any time and **Continue** later. The result stays until you reload or sign out; **Scan again** picks up changes made elsewhere.

The **Trash** action moves items to Google Drive?s trash. Open **Trash** in the sidebar to see what was deleted, **Restore** it, or choose **Empty trash** to delete it for good and free the space. That only touches items deleted **through this index** (marked "deleted in this index"); files deleted in Google Drive itself stay in its trash, and so does anything trashed here before this rule was added. The map needs a tablet or computer, so phones don't show it.

---

<a id="security--privacy"></a>
## 🛡 Security & Privacy

- 🔑 **Your Google credentials never reach the browser.** Every listing, preview, thumbnail and download goes through the Worker.
- 🧱 **Locked to your folders.** Requests for files outside the configured drives are refused, even if someone guesses an ID. Moves can't escape either.
- 🍪 **Signed sessions.** Admin and visitor cookies are HMAC-SHA256 signed, `Secure`, `HttpOnly` and `SameSite=Lax`. Changing a password or removing an account signs that person out immediately.
- 🛂 **Cross-site requests refused.** Every change must come from your own site.
- 🐢 **Password guessing is slowed.** Admin, visitor and folder-password sign-ins allow 10 tries a minute per IP (the `LOGIN_LIMITER` binding in `wrangler.jsonc`). WebDAV sign-ins and guest link passwords count too. A Worker pasted into the dashboard has no such binding, so it counts tries in memory, separately in each running copy. HTTP Basic sign-in on file links isn't limited, because download managers send many requests at once.
- 🔒 **Folder passwords cover search.** Search never shows files from a locked folder unless you're already inside it.
- 🔗 **Signed `/download.aspx` links** work for one file and expire after `LINK_EXPIRY_DAYS` (7 days by default). Changing a folder password doesn't cancel links already handed out.
- 🎟 **Guest links carry their own permission.** The item, last day and password are sealed inside the link with a key made from your credentials. A link opens that item and what is inside it, except folders with their own password.
- 🌍 **Uploads from a link are checked.** Only public `https://` names are fetched, every redirect is checked again, and no cookie or token is sent to the other website.
- 🪄 **The generator keeps nothing.** It's a static page: keys stay in your tab, go only to Google, and disappear when you close it.
- 🙈 **Debug output stays private.** Error details go to your Cloudflare logs, never to visitors.

> [!CAUTION]
> A generated `worker.js` with credentials inside is effectively a key to your Drive. Don't share it or commit it to a public repository. Prefer secrets? Untick **Include credentials in the code**, and the generator lists what to add under **Variables and Secrets** instead.

---

<a id="limits--behaviour"></a>
## 📐 Limits & Behaviour

<details>
<summary><b>Open the fine print</b></summary>
<br>

- **Routing:** with Wrangler, `/api/*`, `/raw/*`, `/thumb/*`, `/dav/*` and drive addresses like `/0:/` run the Worker first; pages and assets come straight from Workers Static Assets. The generated single-file Worker serves its built-in interface itself.
- **Caching:** listings are cached in memory for 30 seconds, and file details and path lookups for up to 5 minutes. Any change you make here clears what it affects at once; a file renamed or moved in Google Drive itself can take that long to show. Other Worker instances may keep their own copy until it expires.
- **Request budget:** each request makes at most 48 calls to Google, including token refreshes and retries. That keeps the Workers Free plan's limits comfortable.
- **Folder sizes:** totals read up to 40 pages of results (50 folders per query). Very large folders show a dash instead of a guess.
- **Storage map:** each scan step is one request that reads up to 1,000 items, four at a time, so a drive with 100,000 files takes at least 100 requests. If Google limits requests, the scan waits and retries. Shortcuts, Forms and Sites are left out, and so are files in the trash, so the total can be lower than Google's storage figure.
- **Search scope:** subfolder search is bounded; an overly large scope asks you to open a narrower folder. Drive can't filter by size itself, so size filters apply page by page. Use **Load more results** if a page comes back empty.
- **Bulk actions:** the server accepts 12 items per request; the browser sends bigger selections in batches and reports each item's result.
- **Uploads:** parts start at 32 MiB and grow to 95 MiB (99,614,720 bytes, under a 100 MB request cap) while the connection keeps up, and shrink to 8 MiB after repeated failures. Each part streams straight through with one outbound request. A part that stops moving for two minutes is sent again, an offline browser waits until it is back, and a file gives up after nine failed attempts in a row. One file goes up one part at a time, because Google Drive only accepts parts in order.
- **Downloads:** range and conditional headers are supported, so players can seek, download managers can use several connections, and a broken download resumes only if the file hasn't changed. Google Docs, Sheets and Slides export to Office formats (PDF also available). **Download links** lists direct URLs for a folder instead of building a ZIP.
- **Previews:** text previews stop at 5 MiB; Markdown never runs embedded HTML. Office files are opened in the browser, up to 40 MiB. Sheets show the first 2,000 rows and 100 columns with saved values (formulas aren't recalculated), and slides leave out charts, animations and special shapes. Older `.doc`, `.xls` and `.ppt` files have to be downloaded.
- **Shortcuts:** each one is looked up on its own, so a folder with many of them may show only the first ones and say so.
- **WebDAV:** a folder shows up to 10,000 items.

</details>

---

<a id="local-development"></a>
## 🧪 Local Development

```bash
npm ci
cp .dev.vars.example .dev.vars     # add your own Google credentials
npm run build
npm run dev:worker                 # app + API on http://localhost:8787

# In a second terminal, for live UI editing:
npm run dev                        # http://127.0.0.1:5173 (proxies the API)
```

**No Google account handy?** `npx tsx test/serve-fixture.ts` serves synthetic data (a **Fixture Drive**) in place of Wrangler; sign in as `admin` / `test-password`. With Vite and the fixture running, `npx tsx test/dev-proxy-smoke.ts` checks sign-in on both `localhost` and `127.0.0.1`. Never deploy the fixture.

| Command | What it checks |
|---|---|
| `npm run check` | Svelte and TypeScript |
| `npm test` | API, auth, caching, uploads, drives, sign-in, option, storage map, guest link, WebDAV and link upload tests |
| `npx wrangler deploy --dry-run` | That the Worker bundles and its bindings are valid |
| `cd generator && npm test` | The single-file Worker the generator produces |

Project records: [QA.md](QA.md) separates what was tested against mocks, the local Workers runtime and a browser from what still needs live Google and Cloudflare. [AUDIT.md](AUDIT.md) lists the audit findings and fixes.

---

<a id="faq--troubleshooting"></a>
## ❓ FAQ & Troubleshooting

<details>
<summary><b>My index worked for a week, then stopped loading files.</b></summary>
<br>

Your Google app is still in **Testing**, so Google expired the refresh token after 7 days. In Google Auth Platform → **Audience**, choose **Publish app**, then sign in again in the generator (or replace `GOOGLE_REFRESH_TOKEN`).

</details>

<details>
<summary><b>Google says "This app isn't verified". Is that safe?</b></summary>
<br>

Yes, when it's your own client. Google shows this for any unverified app. Click **Advanced → Go to (your app)**. You're granting access to an app you created yourself.

</details>

<details>
<summary><b>The upload and manage buttons are missing.</b></summary>
<br>

Three things must line up: you're signed in as admin, the index uses **Full access** (`DRIVE_SCOPE=drive`), and Google actually granted the full Drive scope when you signed in. If you picked read-only on Google's consent screen, sign in again and allow full access. With several drives, open one first: the drive list itself can't hold files.

</details>

<details>
<summary><b>Two folders have the same name. Which one opens?</b></summary>
<br>

The one you click. The index adds the folder's ID to the address when names repeat. An address you type by hand, or a WebDAV app, has only the name to go by, so rename one of them in Google Drive if you use those.

</details>

<details>
<summary><b>The service account can't see my folder.</b></summary>
<br>

Share the folder or shared drive with the service account's email address (the generator shows it with a Copy button). For a shared drive, add the service account as a member of the drive.

</details>

<details>
<summary><b>"Continue with Google" says redirect_uri_mismatch.</b></summary>
<br>

Add `https://<your-worker>/api/auth/google/callback` as an authorized redirect URI on the client used for sign-in, and wait a few minutes for Google to apply it. With a service account, that's the separate sign-in client.

</details>

<details>
<summary><b>Can download managers (wget, aria2, IDM) use a private index?</b></summary>
<br>

Yes. File links accept HTTP Basic auth with a visitor username and password, e.g. `wget --user=ana --password=… "https://…/api/raw/<id>?download=1"`.

</details>

<details>
<summary><b>Folder sizes show a dash.</b></summary>
<br>

The folder is too big to total within the request budget, so the index shows nothing rather than a wrong number. Open a subfolder, or hide sizes with `SHOW_FILE_SIZE=false` to skip the work entirely.

</details>

<details>
<summary><b>I redeployed and an upload stopped.</b></summary>
<br>

Upload sessions are tied to your credentials and drive settings, so a deploy that changes them ends sessions that were in progress. Start those uploads again.

</details>

<details>
<summary><b>How do I update to a new version?</b></summary>
<br>

**Generator users:** open the generator, fill it in again, and paste the new `worker.js` over the old one. **CLI users:** pull the latest code and run `npm run deploy`. **GitHub Actions:** push to `main`.

</details>

---

<a id="license"></a>
## 📜 License

Amaterasu Index is free software under the **[GNU Affero General Public License v3.0](LICENSE)**.

If you run a modified version as a public service, the AGPL asks you to offer your users its source code. A link in your footer or generator (`GENERATOR_SOURCE_URL`) is the easy way.

---

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/blackflare-mark-dark.svg">
  <img src="docs/assets/blackflare-mark-light.svg" alt="" width="44">
</picture>

### Light up your Drive.

**Deploy Amaterasu Index today.**

<sub>Part of the Amaterasu family · Not affiliated with Google or Cloudflare</sub>

</div>
