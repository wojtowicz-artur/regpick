// @ts-check
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";

// https://astro.build/config
export default defineConfig({
  site: "https://regpick.vercel.app",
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
          href: "https://github.com/wojtowicz-artur/regpick",
        },
      ],
      sidebar: [
        {
          label: "Documentation",
          items: [
            { label: "Getting started", slug: "getting-started" },
            { label: "How-to Guides", slug: "how_to" },
            {
              label: "Configuration Reference",
              slug: "configuration_reference",
            },
            { label: "Registry Format", slug: "registry_format" },
            { label: "Command Stories", slug: "commands_stories" },
            { label: "Changelog", slug: "changelog" },
            { label: "Road to 1.0", slug: "roadmap" },
            { label: "Architecture", slug: "architecture" },
            { label: "MVP Decisions", slug: "mvp-decisions" },
          ],
        },
      ],
    }),
  ],
});
