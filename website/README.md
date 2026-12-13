## Shared AKARI documentation

The AKARI site builds this product from a pinned Git commit. Edit the existing
guide sources, examples and release data alongside the library. Configure the
header links and demo entry in `src/data/akari.json`. Paths start at the manual
root. Keep the documented version in `src/data/release.ts` aligned with the
published package and include the matching archives and checksums.

The shared site owns layout, styles, search and interactive controls. The local
Astro application remains a compatibility preview during migration. Its Worker
must not reclaim the production routes. Keep existing Vercel redirects intact.

# Regpick website

The landing page and documentation use Astro and Starlight. Run the following commands in `website/` with Node.js 24 and npm.

```sh
npm ci
npm run dev
```

## Verify a change

- `npm run check` checks Astro components and TypeScript.
- `npm run build` runs the type checker, generates the static site and Pagefind index, then verifies links, anchors and release checksums.
- `npm run test:demo` installs the downloadable archives in temporary projects and replays the merge, conflict and tracking walkthroughs. Run after the build. Supply a local shadcn 4.24.1 installation with `npm run test:demo -- /path/to/node_modules/shadcn` to install the sample through the reference CLI, as CI does.
- `npm run preview` serves the production build. Use it to test search, the package manager selector, copying commands and the demo on desktop and mobile.

## Observe a walkthrough

A moderated test can listen for the local `regpick-example` DOM event.
Its only detail is `step`. The demo emits `started` at the first change,
`compared` once the visitor has changed both padding and the upstream option,
and `opened_guide` on a guide click. Each event fires at most once per page
load. The component stores no identifiers and sends no analytics events.
Measure CLI completion separately in the test project.

## Update the site

Use `npm outdated` and `npm audit` to review dependencies. Check Starlight’s Astro and Markdown peer ranges before a major upgrade. Keep TypeScript within the range supported by `@astrojs/check`.

Edit guides in `src/content/docs/` and sidebar entries in `astro.config.mjs`. The demo reads `src/data/demo.json`. The sample registry comes from `../examples/simple-utils-registry/`.

The homepage uses the downloadable build specified in `src/data/release.ts`. When changing it, update the getting started guide and provide the matching archive and SHA-256 file in `public/releases/`. Keep previous downloads available for projects that reference them. The archive on the changelog page reads `../CHANGELOG.md`.

## Cloudflare Workers Builds

Connect main with root directory `website` and Node 24. Build with
`npm run check && npm run build:worker` and deploy with
`npx wrangler@4.173.1 deploy`. The Worker serves only /regpick/docs
and its descendants. The product page is maintained separately.
Use the regular build for local root-based previews.
