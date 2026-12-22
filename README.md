# waluna-extensions

Repositório oficial de **Sources** e **Plugins** do **Waluna** (SDK v2).

Adicione no Waluna em **Marketplace → Repositórios** com:

```text
gh:kyl8/waluna-extensions
```

## Conteúdo

- **Plugins:** `discord-rpc`, `cr_avatars`, `cr_banners`, `custom-cursors`
- **Sources:** `animefire`, `animesfhd`, `animezey`, `anitsu`, `anitsu-cartoons`, `onlinecc`, `otakulogia`, `sushi`
- **Ícones:** `icons/<id>.jpg` (Serial Experiments Lain)
- **Tipagens:** `types/waluna.d.ts` (JS) e `types/waluna.lua` (LuaLS)

## Atualizar índice

```bash
node scripts/build-index.mjs
```

> **Nota Lua:** `end` é palavra reservada em Lua; em `waluna.skip.set_segments`, use `["end"] = 180`.
