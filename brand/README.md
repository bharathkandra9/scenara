# SCENARA brand

| File | Use it for |
|---|---|
| `scenara-lockup-horizontal-mono.svg` | The logo in the product: the app's sidebar and sign-in page (drawn by `web/src/ui/components/Logo.tsx` in the theme's text colour). Headers, documents, anywhere with room for a line. |
| `scenara-lockup-stacked.svg` | Centred, display-size uses: the README, splash and about screens, slides. `-dark` is the same for dark backgrounds. |
| `scenara-mark-mono.svg` | Square, small spaces where the name is already present or would be too small to read: avatars, social profiles, one-colour printing. |
| `scenara-app-icon.svg` | The desktop app icon. The icons in `desktop/src-tauri/icons` are generated from it with `pnpm --dir desktop exec tauri icon ../brand/scenara-app-icon.svg -o src-tauri/icons` (keep only the files `tauri.conf.json` lists). The web favicon, `web/public/favicon.svg`, is the same mark and follows the system's light or dark mode. |

Colours: ink `#17140F`, paper `#F4EFE6`, amber `#E3A33B` (the slate's title line, in colour versions only).
Keep the mark's proportions and the spacing between mark and wordmark as drawn.
