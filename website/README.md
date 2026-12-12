# Regpick website

The landing page and documentation use Astro and Starlight. Run the following commands in `website/` with Node.js 24 and npm.

```sh
npm ci
npm run dev
```

## Verify a change

- `npm run check` checks Astro components and TypeScript.
- `npm run build` runs the type checker, generates the static site and Pagefind index, then verifies links, anchors and release checksums.
- `npm run preview` serves the production build. Use it to test search, the package manager selector, copying commands and the demo on desktop and mobile.

## Update the site

Use `npm outdated` and `npm audit` to review dependencies. Check Starlight’s Astro and Markdown peer ranges before a major upgrade. Keep TypeScript within the range supported by `@astrojs/check`.

Edit guides in `src/content/docs/` and sidebar entries in `astro.config.mjs`. The demo reads `src/data/demo.json`. The sample registry comes from `../examples/simple-utils-registry/`.

The homepage uses the downloadable build specified in `src/data/release.ts`. When changing it, update the getting started guide and provide the matching archive and SHA-256 file in `public/releases/`. Keep previous downloads available for projects that reference them. The archive on the changelog page reads `../CHANGELOG.md`.
