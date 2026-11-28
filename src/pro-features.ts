import type { WhatProFeature } from './license/github-obsidian';

export const PRO_FEATURES: WhatProFeature[] = [
	{
		id: 'multi-target',
		line: 'Compile CLAUDE.md, AGENTS.md, .cursor/rules/*.mdc (with globs/alwaysApply YAML), and GEMINI.md simultaneously.',
		gate: { file: 'src/main.ts', text: 'proNotice(MULTI_TARGET_PRO_LEAD)' },
	},
	{
		id: 'project-profiles',
		line: 'Scope rules per project using named profiles filtered by #tag, folder path, and frontmatter property.',
		gate: { file: 'src/settings.ts', text: 'proNotice(PROFILES_PRO_LEAD)' },
	},
	{
		id: 'drift-diff',
		line: 'Inspect a line-by-line drift diff comparing compiled rules against existing target files before overwriting.',
		gate: { file: 'src/modal.ts', text: 'proNotice(DRIFT_DIFF_PRO_LEAD)' },
	},
	{
		id: 'auto-recompile',
		line: 'Auto-recompile target rule files atomically via vault.process whenever a source ADR or rule note changes.',
		gate: { file: 'src/settings.ts', text: 'proNotice(AUTO_RECOMPILE_PRO_LEAD)' },
	},
];
