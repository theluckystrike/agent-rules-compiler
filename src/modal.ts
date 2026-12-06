import { Modal, Notice, TFile, type App } from 'obsidian';
import { renderProValueCard } from './license/github-obsidian';
import {
	computeDriftDiff,
	defaultOutputPathForTarget,
	hasHiddenPathSegment,
	normalizeVaultPath,
	type CompileResult,
	type FreeRuleTargetKind,
	type RuleProfile,
	type RuleTargetKind,
} from './compiler-core';
import {
	DRIFT_DIFF_PRO_LEAD,
	MULTI_TARGET_PRO_LEAD,
	PLUGIN_ID,
	PROFILES_PRO_LEAD,
	PRO_UI,
	isPro,
	proNotice,
} from './pro';
import type AgentRulesCompilerPlugin from './main';

type PreviewTab = 'compiled' | 'diff';

export class RulesCompilerModal extends Modal {
	private selectedTarget: RuleTargetKind;
	private selectedProfileId = '';
	private activeTab: PreviewTab = 'compiled';
	private results: CompileResult[] = [];
	private existingByPath: Record<string, string> = {};
	private statusEl: HTMLElement | null = null;
	private previewEl: HTMLElement | null = null;
	private targetButtons: HTMLButtonElement[] = [];
	private writeAllBtn: HTMLButtonElement | null = null;
	private isClosed = false;
	private refreshSeq = 0;

	constructor(
		app: App,
		private readonly plugin: AgentRulesCompilerPlugin,
	) {
		super(app);
		this.selectedTarget = plugin.settings.primaryTarget;
	}

	onOpen(): void {
		this.isClosed = false;
		this.modalEl.addClass('arc-modal');
		this.setTitle('Agent rules compiler');
		void this.render();
	}

	onClose(): void {
		this.isClosed = true;
		this.targetButtons = [];
		this.statusEl = null;
		this.previewEl = null;
		this.writeAllBtn = null;
		this.contentEl.empty();
	}

	private getSelectedProfile(): RuleProfile | null {
		if (!isPro() || !this.selectedProfileId) return null;
		return this.plugin.settings.profiles.find((p) => p.id === this.selectedProfileId) ?? null;
	}

	private syncTargetButtons(): void {
		for (const el of this.targetButtons) {
			const active = el.getAttribute('data-target') === this.selectedTarget;
			el.toggleClass('is-active', active);
			el.setAttr('aria-pressed', active ? 'true' : 'false');
		}
	}

	private async refreshCompilation(): Promise<void> {
		const seq = ++this.refreshSeq;
		const profile = this.getSelectedProfile();
		const compiled = await this.plugin.compileForModal(this.selectedTarget, profile);
		if (this.isClosed || seq !== this.refreshSeq) return;
		this.results = compiled.results;
		this.existingByPath = compiled.existingByPath;
		this.renderStatusAndPreview();
	}

	private getActiveResult(): CompileResult | null {
		return this.results.find((r) => r.target === this.selectedTarget) ?? this.results[0] ?? null;
	}

	private async render(): Promise<void> {
		const { contentEl } = this;
		contentEl.empty();

		const controls = contentEl.createDiv({ cls: 'arc-controls' });

		// Target selector pills
		const targetGroup = controls.createDiv({ cls: 'arc-control-group' });
		targetGroup.createSpan({ cls: 'arc-label', text: 'Target' });
		const targetRow = targetGroup.createDiv({ cls: 'arc-pill-row' });
		const targets: Array<{ id: RuleTargetKind; label: string; proOnly: boolean }> = [
			{ id: 'claude', label: 'CLAUDE.md', proOnly: false },
			{ id: 'agents', label: 'AGENTS.md', proOnly: false },
			{ id: 'cursor-mdc', label: '.cursor/rules/*.mdc (Pro)', proOnly: true },
			{ id: 'gemini', label: 'GEMINI.md (Pro)', proOnly: true },
		];
		this.targetButtons = [];
		for (const item of targets) {
			const isSelected = this.selectedTarget === item.id;
			const btn = targetRow.createEl('button', {
				text: item.label,
				cls: `arc-pill ${isSelected ? 'is-active' : ''}`,
				attr: {
					type: 'button',
					'data-target': item.id,
					'aria-pressed': isSelected ? 'true' : 'false',
					'aria-label': `Compile target ${item.label}`,
				},
			});
			this.targetButtons.push(btn);
			btn.addEventListener('click', () => {
				if (item.proOnly && !isPro()) {
					proNotice(MULTI_TARGET_PRO_LEAD);
					return;
				}
				this.selectedTarget = item.id;
				this.syncTargetButtons();
				void this.refreshCompilation();
			});
		}

		// Pro profile selector
		const profileGroup = controls.createDiv({ cls: 'arc-control-group' });
		profileGroup.createSpan({ cls: 'arc-label', text: 'Project profile (Pro)' });
		const profileSelect = profileGroup.createEl('select', {
			cls: 'dropdown arc-profile-select',
			attr: { 'aria-label': 'Select project profile' },
		});
		profileSelect.createEl('option', { value: '', text: 'Default vault discovery' });
		for (const p of this.plugin.settings.profiles) {
			profileSelect.createEl('option', { value: p.id, text: p.name });
		}
		profileSelect.value = this.selectedProfileId;
		profileSelect.addEventListener('change', () => {
			if (profileSelect.value && !isPro()) {
				proNotice(PROFILES_PRO_LEAD);
				profileSelect.value = '';
				this.selectedProfileId = '';
				return;
			}
			this.selectedProfileId = profileSelect.value;
			const nextProfile = this.getSelectedProfile();
			if (nextProfile && nextProfile.targets.length > 0 && !nextProfile.targets.includes(this.selectedTarget)) {
				this.selectedTarget = nextProfile.targets[0]!;
				this.syncTargetButtons();
			}
			void this.refreshCompilation();
		});

		// Budget status bar
		this.statusEl = contentEl.createDiv({
			cls: 'arc-budget-bar',
			attr: { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' },
		});

		// Preview / Drift diff tabs
		const tabRow = contentEl.createDiv({ cls: 'arc-tab-row', attr: { role: 'tablist', 'aria-label': 'Output preview mode' } });
		const compiledTabBtn = tabRow.createEl('button', {
			text: 'Compiled preview',
			cls: `arc-tab ${this.activeTab === 'compiled' ? 'is-active' : ''}`,
			attr: {
				type: 'button',
				role: 'tab',
				'data-tab': 'compiled',
				'aria-selected': this.activeTab === 'compiled' ? 'true' : 'false',
			},
		});
		const diffTabBtn = tabRow.createEl('button', {
			text: 'Drift diff (Pro)',
			cls: `arc-tab ${this.activeTab === 'diff' ? 'is-active' : ''}`,
			attr: {
				type: 'button',
				role: 'tab',
				'data-tab': 'diff',
				'aria-selected': this.activeTab === 'diff' ? 'true' : 'false',
			},
		});

		const switchTab = (next: PreviewTab) => {
			if (next === 'diff' && !isPro()) {
				proNotice(DRIFT_DIFF_PRO_LEAD);
				return;
			}
			this.activeTab = next;
			compiledTabBtn.toggleClass('is-active', next === 'compiled');
			compiledTabBtn.setAttr('aria-selected', next === 'compiled' ? 'true' : 'false');
			diffTabBtn.toggleClass('is-active', next === 'diff');
			diffTabBtn.setAttr('aria-selected', next === 'diff' ? 'true' : 'false');
			this.renderStatusAndPreview();
		};
		compiledTabBtn.addEventListener('click', () => switchTab('compiled'));
		diffTabBtn.addEventListener('click', () => switchTab('diff'));
		const onTabKeydown = (ev: KeyboardEvent) => {
			if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
				ev.preventDefault();
				const next: PreviewTab = this.activeTab === 'compiled' ? 'diff' : 'compiled';
				switchTab(next);
				(next === 'compiled' ? compiledTabBtn : diffTabBtn).focus();
			}
		};
		compiledTabBtn.addEventListener('keydown', onTabKeydown);
		diffTabBtn.addEventListener('keydown', onTabKeydown);

		this.previewEl = contentEl.createDiv({ cls: 'arc-preview-wrap' });

		// Action buttons
		const actions = contentEl.createDiv({ cls: 'modal-button-container arc-actions' });
		const copyBtn = actions.createEl('button', {
			text: 'Copy to clipboard',
			cls: 'arc-copy-btn',
			attr: { type: 'button' },
		});
		copyBtn.addEventListener('click', () => {
			const current = this.getActiveResult();
			if (!current) return;
			void navigator.clipboard
				.writeText(current.content)
				.then(() => {
					if (this.plugin.settings.showConfirmationNotices) {
						new Notice(`Copied ${current.outputPath} (${current.lineCount} lines, ~${current.tokenCount} tokens).`);
					}
				})
				.catch((err: unknown) => {
					const msg = err instanceof Error ? err.message : 'Clipboard unavailable.';
					new Notice(`Could not copy compiled rules: ${msg}`);
				});
		});

		const writeBtn = actions.createEl('button', {
			text: 'Write target file',
			cls: 'mod-cta arc-write-btn',
			attr: { type: 'button' },
		});
		writeBtn.addEventListener('click', () => {
			const current = this.getActiveResult();
			if (!current) return;
			void this.plugin
				.writeCompiledResult(current)
				.then(() => {
					this.close();
				})
				.catch((err: unknown) => {
					const msg = err instanceof Error ? err.message : 'Write failed.';
					new Notice(`Could not write ${current.outputPath}: ${msg}`);
				});
		});

		this.writeAllBtn = actions.createEl('button', {
			text: 'Write all targets (Pro)',
			cls: 'arc-write-all-btn',
			attr: { type: 'button' },
		});
		this.writeAllBtn.addEventListener('click', () => {
			if (!isPro()) {
				proNotice(MULTI_TARGET_PRO_LEAD);
				return;
			}
			const profile = this.getSelectedProfile();
			void this.plugin
				.compileAndWriteAllTargets(profile)
				.then(() => {
					this.close();
				})
				.catch((err: unknown) => {
					const msg = err instanceof Error ? err.message : 'Write failed.';
					new Notice(`Could not compile all targets: ${msg}`);
				});
		});

		if (!isPro()) {
			const cardWrap = contentEl.createDiv({ cls: 'arc-pro-card-wrap' });
			renderProValueCard(cardWrap, {
				pluginId: PLUGIN_ID,
				surface: 'compiler-modal',
				detail: PRO_UI.proSummary,
			});
		}

		await this.refreshCompilation();
	}

	private renderStatusAndPreview(): void {
		if (!this.statusEl || !this.previewEl) return;
		this.statusEl.empty();
		this.previewEl.empty();

		const current = this.getActiveResult();
		if (!current) {
			this.statusEl.setText('No matching rule notes found.');
			return;
		}

		const lineRatio = current.lineCount / Math.max(1, current.maxLines);
		const tokenRatio = current.tokenCount / Math.max(1, current.maxTokens);
		const warn = lineRatio >= 0.85 || tokenRatio >= 0.85 || current.truncatedCount > 0 || current.skippedCount > 0;

		const statsRow = this.statusEl.createDiv({ cls: `arc-stats-row ${warn ? 'is-warning' : ''}` });
		statsRow.createSpan({ cls: 'arc-stat-pill', text: `Target: ${current.outputPath}` });
		statsRow.createSpan({ cls: 'arc-stat-pill', text: `Sources: ${current.includedCount}` });
		statsRow.createSpan({ cls: 'arc-stat-pill', text: `Lines: ${current.lineCount} / ${current.maxLines}` });
		statsRow.createSpan({ cls: 'arc-stat-pill', text: `Tokens: ~${current.tokenCount} / ${current.maxTokens}` });
		if (current.truncatedCount > 0 || current.skippedCount > 0) {
			statsRow.createSpan({
				cls: 'arc-stat-pill arc-stat-warn',
				text: `Trimmed: ${current.truncatedCount} truncated, ${current.skippedCount} skipped`,
			});
		}

		if (this.activeTab === 'diff') {
			const existing = this.existingByPath[current.outputPath] ?? '';
			const diff = computeDriftDiff(existing, current.content);
			const summary = this.previewEl.createDiv({ cls: 'arc-diff-summary' });
			summary.setText(
				diff.hasDrift
					? `Drift vs existing ${current.outputPath}: +${diff.addedLines} added, -${diff.removedLines} removed, ${diff.unchangedLines} unchanged`
					: `No drift: ${current.outputPath} is already up to date.`,
			);
			const diffPre = this.previewEl.createEl('pre', { cls: 'arc-diff-pre' });
			for (const line of diff.lines) {
				const prefix = line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' ';
				diffPre.createDiv({
					cls: `arc-diff-line arc-diff-${line.type}`,
					text: `${prefix} ${line.text}`,
				});
			}
			return;
		}

		if (current.includedCount === 0) {
			const empty = this.previewEl.createDiv({ cls: 'arc-empty-state' });
			empty.setText(
				`No matching rule notes found. Mark notes with ${this.plugin.settings.frontmatterKey || 'agent_rule'}: true, #${this.plugin.settings.sourceTag || 'agent-rule'}, or configure a source folder in Settings.`,
			);
		}
		const pre = this.previewEl.createEl('pre', { cls: 'arc-preview-pre' });
		pre.setText(current.content);
	}
}

export function resolveFreeOutputPath(
	target: FreeRuleTargetKind,
	configuredPath: string,
	configuredPrimary: FreeRuleTargetKind,
): string {
	if (target === configuredPrimary && configuredPath.trim()) {
		return configuredPath.trim();
	}
	return defaultOutputPathForTarget(target);
}

export async function readExistingVaultFile(app: App, rawPath: string): Promise<string> {
	const path = normalizeVaultPath(rawPath);
	if (!path) return '';
	const file = app.vault.getAbstractFileByPath(path);
	if (file instanceof TFile) {
		try {
			return await app.vault.read(file);
		} catch {
			return '';
		}
	}
	// Hidden dotfolders/dotfiles such as .cursor/rules/*.mdc are not indexed by getAbstractFileByPath.
	if (hasHiddenPathSegment(path)) {
		try {
			if (await app.vault.adapter.exists(path)) {
				return await app.vault.adapter.read(path);
			}
		} catch {
			return '';
		}
	}
	return '';
}
