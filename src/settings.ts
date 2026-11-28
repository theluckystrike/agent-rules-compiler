import { Modal, PluginSettingTab, Setting, type App, type SettingDefinitionItem } from 'obsidian';
import {
	proNoticeKind,
	redrawKeepFocus,
	renderProValueCard,
	sponsorsSettingItemsWithWhatPro,
} from './license/github-obsidian';
import { helloSettingItems } from './hello/settings';
import {
	normalizeTag,
	normalizeVaultPath,
	type FreeRuleTargetKind,
	type RuleProfile,
	type RuleTargetKind,
} from './compiler-core';
import {
	AUTO_RECOMPILE_PRO_LEAD,
	MULTI_TARGET_PRO_LEAD,
	PLUGIN_ID,
	PROFILES_PRO_LEAD,
	PRO_LABEL,
	PRO_UI,
	isPro,
	proNotice,
} from './pro';
import type AgentRulesCompilerPlugin from './main';

export interface AgentRulesCompilerSettings {
	primaryTarget: FreeRuleTargetKind;
	outputPath: string;
	frontmatterKey: string;
	sourceTag: string;
	sourceFolder: string;
	maxLines: number;
	maxTokens: number;
	includeAttribution: boolean;
	showConfirmationNotices: boolean;
	/** Pro: symmetric multi-target toggles (all 4 enabled by default for Pro multi-target compilation). */
	enableClaudeTarget: boolean;
	enableAgentsTarget: boolean;
	enableCursorMdcTarget: boolean;
	enableGeminiTarget: boolean;
	cursorGlobs: string;
	cursorAlwaysApply: boolean;
	/** Pro: auto-recompile rule files atomically when a matching source note changes. */
	autoRecompile: boolean;
	/** Pro: named project-scoped compilation profiles. */
	profiles: RuleProfile[];
}

export const DEFAULT_SETTINGS: AgentRulesCompilerSettings = {
	primaryTarget: 'claude',
	outputPath: 'CLAUDE.md',
	frontmatterKey: 'agent_rule',
	sourceTag: 'agent-rule',
	sourceFolder: '',
	maxLines: 200,
	maxTokens: 2000,
	includeAttribution: true,
	showConfirmationNotices: true,
	enableClaudeTarget: true,
	enableAgentsTarget: true,
	enableCursorMdcTarget: true,
	enableGeminiTarget: true,
	cursorGlobs: '**/*.ts, **/*.tsx',
	cursorAlwaysApply: true,
	autoRecompile: false,
	profiles: [],
};

function isValidTarget(val: unknown): val is RuleTargetKind {
	return val === 'claude' || val === 'agents' || val === 'cursor-mdc' || val === 'gemini';
}

function normalizeTargets(raw: unknown): RuleTargetKind[] {
	if (!Array.isArray(raw)) return ['claude'];
	const out: RuleTargetKind[] = [];
	for (const item of raw) {
		if (isValidTarget(item) && !out.includes(item)) {
			out.push(item);
		}
	}
	return out.length > 0 ? out : ['claude'];
}

function normalizeProfiles(raw: unknown): RuleProfile[] {
	if (!Array.isArray(raw)) return [];
	const out: RuleProfile[] = [];
	for (let i = 0; i < raw.length; i++) {
		const item: unknown = raw[i];
		if (!item || typeof item !== 'object') continue;
		const r = item as Record<string, unknown>;
		const name = typeof r.name === 'string' ? r.name.trim() : '';
		if (!name) continue;
		const maxLines =
			typeof r.maxLines === 'number' && Number.isFinite(r.maxLines)
				? Math.max(10, Math.min(2000, Math.round(r.maxLines)))
				: 200;
		const maxTokens =
			typeof r.maxTokens === 'number' && Number.isFinite(r.maxTokens)
				? Math.max(50, Math.min(32000, Math.round(r.maxTokens)))
				: 2000;
		out.push({
			id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `profile-${i + 1}`,
			name,
			tag: typeof r.tag === 'string' ? normalizeTag(r.tag) : '',
			folder: typeof r.folder === 'string' ? normalizeVaultPath(r.folder) : '',
			propertyKey: typeof r.propertyKey === 'string' ? r.propertyKey.trim() : '',
			propertyValue: typeof r.propertyValue === 'string' ? r.propertyValue.trim() : '',
			outputDir: typeof r.outputDir === 'string' ? normalizeVaultPath(r.outputDir) : '',
			targets: normalizeTargets(r.targets),
			maxLines,
			maxTokens,
			cursorGlobs: typeof r.cursorGlobs === 'string' ? r.cursorGlobs.trim() : '',
			cursorAlwaysApply: r.cursorAlwaysApply !== false,
		});
	}
	return out;
}

/** Fills gaps and clamps bounds on saved data.json so hand-edited settings never break the plugin. */
export function normalizeSettings(
	saved: Partial<AgentRulesCompilerSettings> | null | undefined,
): AgentRulesCompilerSettings {
	const s = (saved ?? {}) as Record<string, unknown>;
	const primaryTarget: FreeRuleTargetKind = s.primaryTarget === 'agents' ? 'agents' : 'claude';
	const defaultPath = primaryTarget === 'agents' ? 'AGENTS.md' : 'CLAUDE.md';
	const rawOutputPath = typeof s.outputPath === 'string' ? normalizeVaultPath(s.outputPath) : '';

	const parseBoundedInt = (raw: unknown, fallback: number, min: number, max: number): number => {
		const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number.parseInt(raw.trim(), 10) : Number.NaN;
		if (!Number.isFinite(n)) return fallback;
		return Math.max(min, Math.min(max, Math.round(n)));
	};

	return {
		primaryTarget,
		outputPath: rawOutputPath || defaultPath,
		frontmatterKey:
			typeof s.frontmatterKey === 'string' ? s.frontmatterKey.trim() : DEFAULT_SETTINGS.frontmatterKey,
		sourceTag: typeof s.sourceTag === 'string' ? normalizeTag(s.sourceTag) : DEFAULT_SETTINGS.sourceTag,
		sourceFolder: typeof s.sourceFolder === 'string' ? normalizeVaultPath(s.sourceFolder) : '',
		maxLines: parseBoundedInt(s.maxLines, DEFAULT_SETTINGS.maxLines, 10, 2000),
		maxTokens: parseBoundedInt(s.maxTokens, DEFAULT_SETTINGS.maxTokens, 50, 32000),
		includeAttribution:
			typeof s.includeAttribution === 'boolean' ? s.includeAttribution : DEFAULT_SETTINGS.includeAttribution,
		showConfirmationNotices:
			typeof s.showConfirmationNotices === 'boolean'
				? s.showConfirmationNotices
				: DEFAULT_SETTINGS.showConfirmationNotices,
		enableClaudeTarget:
			typeof s.enableClaudeTarget === 'boolean' ? s.enableClaudeTarget : DEFAULT_SETTINGS.enableClaudeTarget,
		enableAgentsTarget:
			typeof s.enableAgentsTarget === 'boolean' ? s.enableAgentsTarget : DEFAULT_SETTINGS.enableAgentsTarget,
		enableCursorMdcTarget:
			typeof s.enableCursorMdcTarget === 'boolean'
				? s.enableCursorMdcTarget
				: DEFAULT_SETTINGS.enableCursorMdcTarget,
		enableGeminiTarget:
			typeof s.enableGeminiTarget === 'boolean' ? s.enableGeminiTarget : DEFAULT_SETTINGS.enableGeminiTarget,
		cursorGlobs: typeof s.cursorGlobs === 'string' ? s.cursorGlobs.trim() : DEFAULT_SETTINGS.cursorGlobs,
		cursorAlwaysApply:
			typeof s.cursorAlwaysApply === 'boolean' ? s.cursorAlwaysApply : DEFAULT_SETTINGS.cursorAlwaysApply,
		autoRecompile: s.autoRecompile === true,
		profiles: normalizeProfiles(s.profiles),
	};
}

/** Resolves the list of enabled target formats for the current tier and settings. */
export function resolveActiveTargets(settings: AgentRulesCompilerSettings, proEnabled: boolean): RuleTargetKind[] {
	if (!proEnabled) {
		return [settings.primaryTarget];
	}
	const enabledMap: Record<RuleTargetKind, boolean> = {
		claude: settings.enableClaudeTarget,
		agents: settings.enableAgentsTarget,
		'cursor-mdc': settings.enableCursorMdcTarget,
		gemini: settings.enableGeminiTarget,
	};
	const ordered: RuleTargetKind[] = [settings.primaryTarget, 'claude', 'agents', 'cursor-mdc', 'gemini'];
	const targets: RuleTargetKind[] = [];
	for (const t of ordered) {
		if (enabledMap[t] && !targets.includes(t)) {
			targets.push(t);
		}
	}
	return targets.length > 0 ? targets : [settings.primaryTarget];
}

class ProfileEditorModal extends Modal {
	private name: string;
	private tag: string;
	private folder: string;
	private propertyKey: string;
	private propertyValue: string;
	private outputDir: string;
	private targets: Set<RuleTargetKind>;
	private maxLines: string;
	private maxTokens: string;
	private cursorGlobs: string;
	private cursorAlwaysApply: boolean;

	constructor(
		app: App,
		private readonly existing: RuleProfile | null,
		private readonly onSave: (profile: RuleProfile) => void,
	) {
		super(app);
		this.name = existing?.name ?? '';
		this.tag = existing?.tag ?? '';
		this.folder = existing?.folder ?? '';
		this.propertyKey = existing?.propertyKey ?? '';
		this.propertyValue = existing?.propertyValue ?? '';
		this.outputDir = existing?.outputDir ?? '';
		this.targets = new Set<RuleTargetKind>(existing?.targets ?? ['claude', 'agents', 'cursor-mdc']);
		this.maxLines = String(existing?.maxLines ?? 200);
		this.maxTokens = String(existing?.maxTokens ?? 2000);
		this.cursorGlobs = existing?.cursorGlobs ?? '**/*.ts';
		this.cursorAlwaysApply = existing?.cursorAlwaysApply ?? true;
	}

	onOpen(): void {
		this.modalEl.addClass('arc-modal');
		this.setTitle(this.existing ? 'Edit project profile' : 'Add project profile');

		new Setting(this.contentEl).setName('Profile name').addText((t) => {
			t.setPlaceholder('Backend API').setValue(this.name);
			t.onChange((v) => {
				this.name = v.trim();
			});
		});

		new Setting(this.contentEl)
			.setName('Scope tag')
			.setDesc('Optional tag without # (matches nested tags such as agent-rule/backend).')
			.addText((t) => {
				t.setPlaceholder('agent-rule/backend').setValue(this.tag);
				t.onChange((v) => {
					this.tag = normalizeTag(v);
				});
			});

		new Setting(this.contentEl)
			.setName('Scope folder')
			.setDesc('Optional vault folder path to restrict source notes.')
			.addText((t) => {
				t.setPlaceholder('ADRs').setValue(this.folder);
				t.onChange((v) => {
					this.folder = normalizeVaultPath(v);
				});
			});

		new Setting(this.contentEl)
			.setName('Frontmatter property key')
			.setDesc('Optional frontmatter property name (for example project).')
			.addText((t) => {
				t.setPlaceholder('project').setValue(this.propertyKey);
				t.onChange((v) => {
					this.propertyKey = v.trim();
				});
			});

		new Setting(this.contentEl)
			.setName('Frontmatter property value')
			.setDesc('Optional expected value for the property above. Leave blank to match any truthy value.')
			.addText((t) => {
				t.setPlaceholder('backend').setValue(this.propertyValue);
				t.onChange((v) => {
					this.propertyValue = v.trim();
				});
			});

		new Setting(this.contentEl)
			.setName('Output folder')
			.setDesc('Optional subfolder inside the vault where compiled files are written.')
			.addText((t) => {
				t.setPlaceholder('Projects/Backend').setValue(this.outputDir);
				t.onChange((v) => {
					this.outputDir = normalizeVaultPath(v);
				});
			});

		const targetDefs: Array<{ id: RuleTargetKind; label: string }> = [
			{ id: 'claude', label: 'Include CLAUDE.md' },
			{ id: 'agents', label: 'Include AGENTS.md' },
			{ id: 'cursor-mdc', label: 'Include .cursor/rules/*.mdc' },
			{ id: 'gemini', label: 'Include GEMINI.md' },
		];
		for (const def of targetDefs) {
			new Setting(this.contentEl).setName(def.label).addToggle((tg) => {
				tg.setValue(this.targets.has(def.id));
				tg.onChange((v) => {
					if (v) this.targets.add(def.id);
					else this.targets.delete(def.id);
				});
			});
		}

		new Setting(this.contentEl).setName('Max lines budget').addText((t) => {
			t.setPlaceholder('200').setValue(this.maxLines);
			t.onChange((v) => {
				this.maxLines = v.trim();
			});
		});

		new Setting(this.contentEl).setName('Max tokens budget').addText((t) => {
			t.setPlaceholder('2000').setValue(this.maxTokens);
			t.onChange((v) => {
				this.maxTokens = v.trim();
			});
		});

		new Setting(this.contentEl)
			.setName('Cursor rule globs')
			.setDesc('Glob pattern written to .cursor/rules/*.mdc YAML frontmatter.')
			.addText((t) => {
				t.setPlaceholder('**/*.ts, **/*.tsx').setValue(this.cursorGlobs);
				t.onChange((v) => {
					this.cursorGlobs = v.trim();
				});
			});

		new Setting(this.contentEl)
			.setName('Cursor alwaysApply')
			.setDesc('Set alwaysApply in .cursor/rules/*.mdc YAML frontmatter.')
			.addToggle((tg) => {
				tg.setValue(this.cursorAlwaysApply);
				tg.onChange((v) => {
					this.cursorAlwaysApply = v;
				});
			});

		const actions = this.contentEl.createDiv({ cls: 'modal-button-container' });
		const cancelBtn = actions.createEl('button', { text: 'Cancel', attr: { type: 'button' } });
		cancelBtn.addEventListener('click', () => this.close());
		const saveBtn = actions.createEl('button', {
			text: 'Save profile',
			cls: 'mod-cta',
			attr: { type: 'button' },
		});
		saveBtn.addEventListener('click', () => {
			if (!this.name) return;
			const parsedLines = Number.parseInt(this.maxLines, 10);
			const parsedTokens = Number.parseInt(this.maxTokens, 10);
			const selectedTargets = Array.from(this.targets);
			this.onSave({
				id: this.existing?.id ?? `profile-${Date.now()}`,
				name: this.name,
				tag: this.tag,
				folder: this.folder,
				propertyKey: this.propertyKey,
				propertyValue: this.propertyValue,
				outputDir: this.outputDir,
				targets: selectedTargets.length > 0 ? selectedTargets : ['claude'],
				maxLines: Number.isFinite(parsedLines) ? Math.max(10, Math.min(2000, parsedLines)) : 200,
				maxTokens: Number.isFinite(parsedTokens) ? Math.max(50, Math.min(32000, parsedTokens)) : 2000,
				cursorGlobs: this.cursorGlobs,
				cursorAlwaysApply: this.cursorAlwaysApply,
			});
			this.close();
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

export class AgentRulesCompilerSettingTab extends PluginSettingTab {
	plugin: AgentRulesCompilerPlugin;

	constructor(app: App, plugin: AgentRulesCompilerPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [...this.productSettingDefinitions(), ...helloSettingItems()];
	}

	productSettingDefinitions(): SettingDefinitionItem[] {
		const s = this.plugin.settings;

		return [
			{
				type: 'group',
				heading: 'Rule discovery and budget',
				items: [
					{
						name: 'Primary rule target',
						desc: 'Choose whether free compilation targets CLAUDE.md or AGENTS.md.',
						control: {
							type: 'dropdown',
							key: 'primaryTarget',
							options: {
								claude: 'CLAUDE.md',
								agents: 'AGENTS.md',
							},
							defaultValue: DEFAULT_SETTINGS.primaryTarget,
						},
					},
					{
						name: 'Output file path',
						desc: 'Vault path for the primary compiled rule file (for example CLAUDE.md or AGENTS.md).',
						control: {
							type: 'text',
							key: 'outputPath',
							placeholder: 'CLAUDE.md',
							defaultValue: DEFAULT_SETTINGS.outputPath,
						},
					},
					{
						name: 'Frontmatter property key',
						desc: 'Include notes whose YAML frontmatter sets this property to true.',
						control: {
							type: 'text',
							key: 'frontmatterKey',
							placeholder: 'agent_rule',
							defaultValue: DEFAULT_SETTINGS.frontmatterKey,
						},
					},
					{
						name: 'Source tag',
						desc: 'Include notes carrying this tag without # (nested tags also match).',
						control: {
							type: 'text',
							key: 'sourceTag',
							placeholder: 'agent-rule',
							defaultValue: DEFAULT_SETTINGS.sourceTag,
						},
					},
					{
						name: 'Source folder',
						desc: 'Optional folder path whose notes are always included (for example ADRs or Rules).',
						control: {
							type: 'text',
							key: 'sourceFolder',
							placeholder: 'ADRs',
							defaultValue: DEFAULT_SETTINGS.sourceFolder,
						},
					},
					{
						name: 'Max lines budget',
						desc: 'Hard line limit for compiled rule files (200 keeps Claude Code memory lean).',
						control: {
							type: 'text',
							key: 'maxLinesText',
							placeholder: '200',
							defaultValue: String(DEFAULT_SETTINGS.maxLines),
						},
					},
					{
						name: 'Max tokens budget',
						desc: 'Estimated token limit for compiled rule files before clean truncation.',
						control: {
							type: 'text',
							key: 'maxTokensText',
							placeholder: '2000',
							defaultValue: String(DEFAULT_SETTINGS.maxTokens),
						},
					},
					{
						name: 'Include source wikilink attribution',
						desc: 'Add a Source wikilink under each compiled section heading.',
						control: {
							type: 'toggle',
							key: 'includeAttribution',
							defaultValue: DEFAULT_SETTINGS.includeAttribution,
						},
					},
					{
						name: 'Show confirmation notices',
						desc: 'Display a short notice after copying or writing compiled rule files.',
						control: {
							type: 'toggle',
							key: 'showConfirmationNotices',
							defaultValue: DEFAULT_SETTINGS.showConfirmationNotices,
						},
					},
				],
			},
			{
				type: 'group',
				heading: `Multi-target and auto-recompile (${PRO_LABEL})`,
				items: [
					{
						name: `Compile CLAUDE.md (${PRO_LABEL})`,
						desc: 'Include CLAUDE.md when running multi-target compilation or auto-recompile.',
						control: {
							type: 'toggle',
							key: 'enableClaudeTarget',
							defaultValue: DEFAULT_SETTINGS.enableClaudeTarget,
						},
					},
					{
						name: `Compile AGENTS.md (${PRO_LABEL})`,
						desc: 'Include AGENTS.md when running multi-target compilation or auto-recompile.',
						control: {
							type: 'toggle',
							key: 'enableAgentsTarget',
							defaultValue: DEFAULT_SETTINGS.enableAgentsTarget,
						},
					},
					{
						name: `Compile .cursor/rules/*.mdc (${PRO_LABEL})`,
						desc: 'Include a Cursor rule file with YAML frontmatter globs and alwaysApply.',
						control: {
							type: 'toggle',
							key: 'enableCursorMdcTarget',
							defaultValue: DEFAULT_SETTINGS.enableCursorMdcTarget,
						},
					},
					{
						name: `Compile GEMINI.md (${PRO_LABEL})`,
						desc: 'Include GEMINI.md when running multi-target compilation or auto-recompile.',
						control: {
							type: 'toggle',
							key: 'enableGeminiTarget',
							defaultValue: DEFAULT_SETTINGS.enableGeminiTarget,
						},
					},
					{
						name: `Cursor rule globs (${PRO_LABEL})`,
						desc: 'Comma-separated glob pattern written into .cursor/rules/*.mdc frontmatter.',
						control: {
							type: 'text',
							key: 'cursorGlobs',
							placeholder: '**/*.ts, **/*.tsx',
							defaultValue: DEFAULT_SETTINGS.cursorGlobs,
						},
					},
					{
						name: `Cursor alwaysApply (${PRO_LABEL})`,
						desc: 'Set alwaysApply to true in generated .cursor/rules/*.mdc frontmatter.',
						control: {
							type: 'toggle',
							key: 'cursorAlwaysApply',
							defaultValue: DEFAULT_SETTINGS.cursorAlwaysApply,
						},
					},
					{
						name: `Auto-recompile on source note change (${PRO_LABEL})`,
						desc: 'Automatically update compiled rule files via atomic vault.process when a rule note changes.',
						control: {
							type: 'toggle',
							key: 'autoRecompile',
							defaultValue: DEFAULT_SETTINGS.autoRecompile,
						},
					},
				],
			},
			{
				type: 'list',
				heading: `Project profiles (${PRO_LABEL})`,
				emptyState: 'No project profiles yet. Add a profile to scope rules by tag, folder, or frontmatter property.',
				onDelete: (index: number) => {
					if (!isPro()) {
						proNotice(PROFILES_PRO_LEAD);
						return;
					}
					const next = this.plugin.settings.profiles.filter((_, i) => i !== index);
					this.plugin.settings = normalizeSettings({ ...this.plugin.settings, profiles: next });
					void this.plugin.saveSettings().then(() => this.update());
				},
				addItem: {
					name: 'Add project profile',
					action: () => {
						if (!isPro()) {
							proNotice(PROFILES_PRO_LEAD);
							return;
						}
						const modal = this.plugin.trackModal(
							new ProfileEditorModal(this.app, null, (profile) => {
								const next = [...this.plugin.settings.profiles, profile];
								this.plugin.settings = normalizeSettings({ ...this.plugin.settings, profiles: next });
								void this.plugin.saveSettings().then(() => this.update());
							}),
						);
						modal.open();
					},
				},
				items: s.profiles.map((profile) => {
					const scopes = [
						profile.tag ? `#${profile.tag}` : '',
						profile.folder ? `${profile.folder}/` : '',
						profile.propertyKey
							? profile.propertyValue
								? `${profile.propertyKey}=${profile.propertyValue}`
								: profile.propertyKey
							: '',
					].filter(Boolean);
					return {
						name: profile.name,
						desc: `${scopes.join(' · ') || 'Default discovery'} -> ${profile.targets.join(', ')} (${profile.maxLines} lines)`,
						action: () => {
							if (!isPro()) {
								proNotice(PROFILES_PRO_LEAD);
								return;
							}
							const modal = this.plugin.trackModal(
								new ProfileEditorModal(this.app, profile, (updated) => {
									const next = this.plugin.settings.profiles.map((p) =>
										p.id === profile.id ? { ...updated, id: profile.id } : p,
									);
									this.plugin.settings = normalizeSettings({ ...this.plugin.settings, profiles: next });
									void this.plugin.saveSettings().then(() => this.update());
								}),
							);
							modal.open();
						},
					};
				}),
			},
			{
				name: 'Pro catalog value',
				visible: () => !this.plugin.pro || proNoticeKind(this.plugin.pro) === 'pitch',
				render: (setting: Setting) => {
					setting.settingEl.empty();
					renderProValueCard(setting.settingEl, {
						pluginId: PLUGIN_ID,
						surface: 'settings',
						detail: PRO_UI.proSummary,
					});
				},
			},
			...(this.plugin.pro
				? sponsorsSettingItemsWithWhatPro(this.plugin.pro, PRO_UI, () => this.plugin.openWhatPro())
				: []),
		];
	}

	getControlValue(key: string): unknown {
		if (key === 'maxLinesText') return String(this.plugin.settings.maxLines);
		if (key === 'maxTokensText') return String(this.plugin.settings.maxTokens);
		return (this.plugin.settings as unknown as Record<string, unknown>)[key];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		if (
			key === 'enableClaudeTarget' ||
			key === 'enableAgentsTarget' ||
			key === 'enableCursorMdcTarget' ||
			key === 'enableGeminiTarget' ||
			key === 'cursorGlobs' ||
			key === 'cursorAlwaysApply'
		) {
			if (!isPro()) {
				proNotice(MULTI_TARGET_PRO_LEAD);
				redrawKeepFocus(this);
				return;
			}
			this.plugin.settings = normalizeSettings({ ...this.plugin.settings, [key]: value });
			await this.plugin.saveSettings();
			return;
		}

		if (key === 'autoRecompile') {
			if (!isPro()) {
				proNotice(AUTO_RECOMPILE_PRO_LEAD);
				redrawKeepFocus(this);
				return;
			}
			this.plugin.settings = normalizeSettings({ ...this.plugin.settings, autoRecompile: value === true });
			await this.plugin.saveSettings();
			return;
		}

		if (key === 'maxLinesText') {
			this.plugin.settings = normalizeSettings({ ...this.plugin.settings, maxLines: value as number });
			await this.plugin.saveSettings();
			return;
		}

		if (key === 'maxTokensText') {
			this.plugin.settings = normalizeSettings({ ...this.plugin.settings, maxTokens: value as number });
			await this.plugin.saveSettings();
			return;
		}

		if (key === 'primaryTarget') {
			const nextTarget: FreeRuleTargetKind = value === 'agents' ? 'agents' : 'claude';
			const currentOut = this.plugin.settings.outputPath;
			const nextOut =
				currentOut === 'CLAUDE.md' || currentOut === 'AGENTS.md'
					? nextTarget === 'agents'
						? 'AGENTS.md'
						: 'CLAUDE.md'
					: currentOut;
			this.plugin.settings = normalizeSettings({
				...this.plugin.settings,
				primaryTarget: nextTarget,
				outputPath: nextOut,
			});
			await this.plugin.saveSettings();
			redrawKeepFocus(this);
			return;
		}

		if (
			key === 'outputPath' ||
			key === 'frontmatterKey' ||
			key === 'sourceTag' ||
			key === 'sourceFolder' ||
			key === 'includeAttribution' ||
			key === 'showConfirmationNotices'
		) {
			this.plugin.settings = normalizeSettings({ ...this.plugin.settings, [key]: value });
			await this.plugin.saveSettings();
		}
	}
}
