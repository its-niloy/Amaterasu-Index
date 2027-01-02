# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

TypeScript, Hono, Svelte 5, Vite, Cloudflare Workers Static Assets. Node >=24 for tooling.

## Users

Public visitors browse, search, preview and download files. Signed-in administrators upload and manage the configured Google Drive tree. Confirmed by the user.

## Product Purpose

Amaterasu Index is a typed, modular Google Drive file index running on Cloudflare Workers.

## Capabilities and Constraints

Browsing, scoped search, recursive folder-size estimates, media previews, Workspace exports, quota, link lists, folder uploads, uploads from a link, admin management, guest links and an admin storage map (list and treemap, tablet and desktop only). Favourites, past searches and Continue watching live in the visitor's browser, because the index needs no database. One is optional: a Cloudflare D1 binding called ACTIVITY keeps the admin's Activity history (sign-ins, downloads and changes, 90 days, no network addresses). Office files are drawn in the browser and never sent to another service. Read-only WebDAV is off by default. Drive credentials stay in Worker Secrets. Streaming resumable uploads grow from 16 to 95 MiB. Remain compatible with Workers Free and bound recursive work and batches. No Tailwind or external component library. Public browsing is the default; existing private-index settings remain supported.

## Brand Commitments

Exact Amaterasu WebUI design system and the shell/layout specified by the user. Use Amaterasu's original Blackflare logo and favicon, per the user's follow-up. Dark default, light counterpart, always-dark sidebar.

## Accessibility & Inclusion

Keyboard operation, visible focus, reduced-motion support, text contrast >=4.5:1, 44px touch controls and responsive bottom-sheet dialogs.
