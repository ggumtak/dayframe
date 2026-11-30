# Dayframe Quest Design (Habitica RPG × Pet Evolution × Boss Raid)

Look: **Habitica-inspired Retro-Modern RPG** — royal purple Hero HUD (`#432874` / `#392066`), pixel-art avatar + mount + companion pet, vibrant HP (red), XP (amber gold), MP (sky blue), Gold, Gems, Combo, and Boss bars over Arcane Midnight (`#130F21`, default dark) or Crisp Lavender (`#F3F0FA`, light).

## Core Principles

1. **Immediate Gratification (Short-Cycle Dopamine)**: Every completed task, habit check-in, focus session, thought diary entry, mistake reflection, or `+` quick habit triggers instant visual & haptic bursts (`+XP`, `+Gold`, `COMBO`, `CRITICAL`, Boss damage, random Egg/Potion/Food drops, Daily Treasure Chests).
2. **Long-Term Retention without Burnout**: 48 collectible pets & legendary mounts (8 species × 6 hatching potions, 4 growth stages), Finch-style pet adventures accelerated by completing tasks, 10+ progressive raid bosses, 4 RPG classes with 8 active skills, equipment upgrades that visibly dress the pixel avatar, custom real-life rewards, lucky gacha with pity, mastery tiers, achievements, and fair HP tension (capped daily boss retaliation, streak shields, Inn Rest mode, and tavern revival that never wipes levels or gear).
3. **Zero Feature Loss**: All existing Dayframe workflows — Today (List / Timeline / Eisenhower Matrix / Plan Day), Inbox & Projects, Upcoming Calendar (Week / Month / Year), Habits & Heatmaps & Routines, Focus Pomodoro, Thought Diary + AI Topic Suggestions + Carnegie Mistake Note, AI Assistant Hub, Offline Sync, Backup, Widgets, and In-App Updates — remain intact and directly fuel the RPG loop.
4. **Token Discipline & Contrast**: Every UI colour comes from `useTheme().colors` (`src/theme/tokens.ts`); pixel-art sprite palettes live exclusively in `src/features/rpg/sprites.ts` (allow-listed in `src/theme/colorBudget.ts`). All text & RPG HUD contrasts meet WCAG AA (`tokens.test.ts`).
5. **Clean Copy**: No visible gesture hints on screen (`copyBudget.test.ts`).
