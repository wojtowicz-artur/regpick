// @ts-check
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";

// https://astro.build/config
export default defineConfig({
  site: process.env.AKARI_DOCS ? "https://akariworks.dev" : "https://regpick.vercel.app",
  base: process.env.AKARI_DOCS ? "/regpick/" : "/",
  integrations: [
    starlight({
      title: "Regpick",
      components: {
        Hero: "./src/components/Hero.astro",
        Header: "./src/components/Header.astro",
        Head: "./src/components/Analytics.astro",
      },
      customCss: ["./src/styles/custom.css"],
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/akariworks-dev/regpick",
        },
      ],
      sidebar: [
        {
          label: "Guides",
          items: [
            { label: "Getting started", slug: "getting-started" },
            { label: "Track shadcn components", slug: "preview" },
            { label: "Production rollout", slug: "production" },
            { label: "How-to guides", slug: "how_to" },
          ],
        },
        {
          label: "Reference",
          items: [
            { label: "Commands", slug: "commands_stories" },
            { label: "Configuration", slug: "configuration_reference" },
            { label: "Registry format", slug: "registry_format" },
          ],
        },
        {
          label: "Project",
          items: [
            { label: "Changelog", slug: "changelog" },
            { label: "Road to 1.0", slug: "roadmap" },
            { label: "Architecture", slug: "architecture" },
          ],
        },
      ],
    }),
  ],
});
