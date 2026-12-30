# Contributing

Start with the [viewer setup](README.md) and [test guide](docs/testing.md). You can work on the 3D model, layout and interaction tests without a firmware dump.

- Keep changes focused. Use a short commit subject such as `fix: cancel self-timers on firmware screen changes`.
- For model geometry, markings, materials and mechanical details, link a photograph of the matching hardware in [MODEL_REFERENCES.md](MODEL_REFERENCES.md). Explain which detail the image confirms. Keep large images out of Git.
- For controls, check the hit area, motion, firmware response and visible feedback. Distinguish mechanical clicks from firmware audio. Test cancellation, repeated input, end stops and silent mode where applicable.
- For firmware changes, document the version and distinguish observed guest behavior from browser simulation. Include a regression test when possible.
- Run `pnpm check` from the repository root. Describe the browser, steps and results for interactive changes. Mention any checks you could not run.

Contributions are licensed under the [MIT License](LICENSE).

Before sharing logs, remove personal paths, identifiers and photo metadata. Keep firmware, compiled shims, backups, photos, tokens and generated assets out of commits and issue attachments.
