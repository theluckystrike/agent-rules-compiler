import { Notice, Plugin, TAbstractFile, TFile } from 'obsidian';
import type { SponsorsManager } from './license/index';
import { WHAT_PRO_TITLE, createGitHubSponsors, type WhatProModal } from './license/github-obsidian';
import { setupHello } from './hello/index';
import WHATS_NEW from './whats-new.json';
import {
	compileMultiTarget,
	compileRules,
	defaultOutputPathForTarget,
	hasHiddenPathSegment,
	isManagedOutputPath,
	matchesProfile,
	matchesRuleSource,
	normalizeVaultPath,
	type CompileResult,
	type RuleProfile,
	type RuleSourceNote,
	type RuleTargetKind,
} from './compiler-core';
import { RulesCompilerModal, readExistingVaultFile, resolveFreeOutputPath } from './modal';
import {
	MULTI_TARGET_PRO_LEAD,
	SPONSORS,
	UPGRADE_COMMAND_ID,
	UPGRADE_COMMAND_NAME,
	bindPro,
	bindWhatPro,
	isPro,
	openUpgradePage,
	proNotice,
	resetPro,
} from './pro';
import {
	AgentRulesCompilerSettingTab,
	DEFAULT_SETTINGS,
	normalizeSettings,
	resolveActiveTargets,
	type AgentRulesCompilerSettings,
} from './settings';
import { openWhatPro } from './what-pro';

/** Periodic tick to check if the cached sponsorship is due for a 7-day refresh. Sends no request unless signed in and due. */
const PRO_TICK_MS = 6 * 60 * 60 * 1000;
const AUTO_RECOMPILE_DEBOUNCE_MS = 750;

export const OPEN_COMPILER_COMMAND_ID = 'open-rules-compiler';
export const COPY_RULES_COMMAND_ID = 'copy-compiled-rules';
export const COMPILE_ALL_COMMAND_ID = 'compile-all-targets';
export const WHAT_PRO_COMMAND_ID = 'what-pro-adds';

export default class AgentRulesCompilerPlugin extends Plugin {
	settings: AgentRulesCompilerSettings = DEFAULT_SETTINGS;
	pro: SponsorsManager | null = null;
	private settingTab: AgentRulesCompilerSettingTab | null = null;
	private openModals = new Set<{ close: () => void }>();
	private autoRecompileTimer: number | null = null;
	private isAutoCompiling = false;
	private pendingAutoRecompile = false;
	private unloaded = false;

	async onload(): Promise<void> {
		await this.loadSettings();

		this.pro = createGitHubSponsors(this.app, this.manifest.id, SPONSORS, this);
		this.pro.init();
		bindPro(this.pro);
		bindWhatPro(() => this.openWhatPro());

		this.app.workspace.onLayoutReady(() => {
			void this.pro?.refresh();
		});
		this.registerInterval(
			window.setInterval(() => {
				void this.pro?.refresh();
			}, PRO_TICK_MS),
		);

		this.addCommand({
			id: OPEN_COMPILER_COMMAND_ID,
			name: 'Compile agent rules',
			callback: () => {
				this.openCompilerModal();
			},
		});

		this.addCommand({
			id: COPY_RULES_COMMAND_ID,
			name: 'Copy compiled agent rules',
			callback: () => {
				void this.copyPrimaryCompiledRules();
			},
		});

		this.addCommand({
			id: COMPILE_ALL_COMMAND_ID,
			name: 'Compile all target rule files (Pro)',
			callback: () => {
				if (!isPro()) {
					proNotice(MULTI_TARGET_PRO_LEAD);
					return;
				}
				void this.compileAndWriteAllTargets(null);
			},
		});

		this.addCommand({
			id: WHAT_PRO_COMMAND_ID,
			name: WHAT_PRO_TITLE,
			callback: () => {
				this.openWhatPro();
			},
		});

		this.addCommand({
			id: UPGRADE_COMMAND_ID,
			name: UPGRADE_COMMAND_NAME,
			callback: () => {
				openUpgradePage('command');
			},
		});

		this.registerEvent(
			this.app.vault.on('modify', (file) => {
				this.scheduleAutoRecompileIfEligible(file);
			}),
		);
		this.registerEvent(
			this.app.vault.on('delete', (file) => {
				this.scheduleAutoRecompileIfEligible(file);
			}),
		);
		this.registerEvent(
			this.app.vault.on('rename', (file) => {
				this.scheduleAutoRecompileIfEligible(file);
			}),
		);
		this.registerEvent(
			this.app.metadataCache.on('changed', (file) => {
				this.scheduleAutoRecompileIfEligible(file);
			}),
		);

		this.settingTab = new AgentRulesCompilerSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		setupHello(this, WHATS_NEW);
	}

	onunload(): void {
		this.unloaded = true;
		if (this.autoRecompileTimer !== null) {
			window.clearTimeout(this.autoRecompileTimer);
			this.autoRecompileTimer = null;
		}
		for (const modal of [...this.openModals]) {
			modal.close();
		}
		this.openModals.clear();
		this.pro?.dispose();
		this.pro = null;
		resetPro();
	}

	async loadSettings(): Promise<void> {
		const raw = (await this.loadData()) as Partial<AgentRulesCompilerSettings> | null;
		this.settings = normalizeSettings(raw);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	trackModal<T extends { close: () => void; onClose: () => void }>(modal: T): T {
		this.openModals.add(modal);
		const origClose = modal.onClose.bind(modal);
		modal.onClose = () => {
			this.openModals.delete(modal);
			origClose();
		};
		return modal;
	}

	openCompilerModal(): RulesCompilerModal {
		const modal = this.trackModal(new RulesCompilerModal(this.app, this));
		modal.open();
		return modal;
	}

	openWhatPro(): WhatProModal {
		return this.trackModal(openWhatPro(this.app, this.pro, this.manifest.id, this.manifest.name));
	}

	/** Collects all managed output paths so compilation and auto-recompile never ingest or loop on output files. */
	getManagedOutputPaths(): string[] {
		const paths = new Set<string>([
			this.settings.outputPath,
			'CLAUDE.md',
			'AGENTS.md',
			'GEMINI.md',
			defaultOutputPathForTarget('cursor-mdc'),
		]);
		for (const profile of this.settings.profiles) {
			for (const target of profile.targets) {
				paths.add(defaultOutputPathForTarget(target, profile.outputDir, profile.name));
			}
		}
		return Array.from(paths).map(normalizeVaultPath).filter(Boolean);
	}

	/** Reads matching source notes from the vault, skipping managed compiler outputs. */
	async collectSourceNotes(profile: RuleProfile | null): Promise<RuleSourceNote[]> {
		const managedPaths = this.getManagedOutputPaths();
		const files = this.app.vault.getMarkdownFiles();
		const notes: RuleSourceNote[] = [];

		for (const file of files) {
			if (isManagedOutputPath(file.path, managedPaths)) continue;
			const cache = this.app.metadataCache.getFileCache(file);
			const tags: string[] = [];
			if (Array.isArray(cache?.tags)) {
				for (const t of cache.tags) {
					if (typeof t.tag === 'string') tags.push(t.tag);
				}
			}
			const frontmatter = cache?.frontmatter ? { ...cache.frontmatter } : undefined;
			let content: string;
			try {
				content = await this.app.vault.cachedRead(file);
			} catch {
				continue;
			}
			const candidate: RuleSourceNote = {
				path: file.path,
				title: file.basename,
				content,
				frontmatter,
				tags,
				mtime: file.stat.mtime,
			};

			const matches = profile
				? matchesProfile(candidate, profile)
				: matchesRuleSource(candidate, {
						frontmatterKey: this.settings.frontmatterKey,
						tag: this.settings.sourceTag,
						folder: this.settings.sourceFolder,
					});
			if (matches) {
				notes.push(candidate);
			}
		}

		return notes;
	}

	/** Compiles rules for the modal preview and loads existing vault content for drift diff. */
	async compileForModal(
		selectedTarget: RuleTargetKind,
		profile: RuleProfile | null,
	): Promise<{ results: CompileResult[]; existingByPath: Record<string, string> }> {
		const notes = await this.collectSourceNotes(profile);
		const proEnabled = isPro();
		const existingByPath: Record<string, string> = {};

		if (profile && proEnabled) {
			const targets = profile.targets.includes(selectedTarget)
				? profile.targets
				: [selectedTarget, ...profile.targets];
			for (const t of targets) {
				const outPath = defaultOutputPathForTarget(t, profile.outputDir, profile.name);
				existingByPath[outPath] = await readExistingVaultFile(this.app, outPath);
			}
			const results = compileMultiTarget(
				notes,
				targets,
				{
					outputDir: profile.outputDir,
					profileSlug: profile.name,
					maxLines: profile.maxLines,
					maxTokens: profile.maxTokens,
					includeAttribution: this.settings.includeAttribution,
					cursorGlobs: profile.cursorGlobs,
					cursorAlwaysApply: profile.cursorAlwaysApply,
				},
				true,
				existingByPath,
			);
			return { results, existingByPath };
		}

		const effectiveTarget: RuleTargetKind = proEnabled
			? selectedTarget
			: selectedTarget === 'agents'
				? 'agents'
				: 'claude';
		const outputPath =
			effectiveTarget === 'claude' || effectiveTarget === 'agents'
				? resolveFreeOutputPath(effectiveTarget, this.settings.outputPath, this.settings.primaryTarget)
				: defaultOutputPathForTarget(effectiveTarget);
		existingByPath[outputPath] = await readExistingVaultFile(this.app, outputPath);

		const result = compileRules(notes, {
			target: effectiveTarget,
			outputPath,
			maxLines: this.settings.maxLines,
			maxTokens: this.settings.maxTokens,
			includeAttribution: this.settings.includeAttribution,
			cursorGlobs: this.settings.cursorGlobs,
			cursorAlwaysApply: this.settings.cursorAlwaysApply,
			existingContent: existingByPath[outputPath],
		});
		return { results: [result], existingByPath };
	}

	/** Copies the compiled primary rule file to the clipboard. */
	async copyPrimaryCompiledRules(): Promise<CompileResult> {
		const { results } = await this.compileForModal(this.settings.primaryTarget, null);
		const primary = results[0]!;
		try {
			await navigator.clipboard.writeText(primary.content);
			if (this.settings.showConfirmationNotices) {
				new Notice(`Copied ${primary.outputPath} (${primary.lineCount} lines, ~${primary.tokenCount} tokens).`);
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : 'Clipboard unavailable.';
			new Notice(`Could not copy compiled rules: ${msg}`);
		}
		return primary;
	}

	/** Ensures parent folders exist before creating a compiled rule file (uses adapter for hidden dotfolders). */
	private async ensureFolderPath(folderPath: string, useAdapter: boolean): Promise<void> {
		const parts = normalizeVaultPath(folderPath).split('/').filter(Boolean);
		let current = '';
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			if (useAdapter || part.startsWith('.')) {
				if (!(await this.app.vault.adapter.exists(current))) {
					await this.app.vault.adapter.mkdir(current);
				}
			} else if (!this.app.vault.getAbstractFileByPath(current)) {
				await this.app.vault.createFolder(current);
			}
		}
	}

	/**
	 * Writes a compiled rule file atomically via vault.process for indexed TFiles,
	 * or via vault.adapter for hidden dotfolder targets such as `.cursor/rules/*.mdc`.
	 * Returns true if the file was written, or false if skipped because content was unchanged.
	 */
	async writeCompiledResult(
		result: CompileResult,
		silent = false,
		skipIfUnchanged = false,
	): Promise<boolean> {
		const targetPath = normalizeVaultPath(result.outputPath);
		const existing = this.app.vault.getAbstractFileByPath(targetPath);

		if (existing instanceof TFile) {
			if (skipIfUnchanged) {
				const prev = await this.app.vault.read(existing);
				if (prev === result.content) return false;
			}
			await this.app.vault.process(existing, () => result.content);
		} else if (hasHiddenPathSegment(targetPath)) {
			if (skipIfUnchanged && (await this.app.vault.adapter.exists(targetPath))) {
				const prev = await this.app.vault.adapter.read(targetPath);
				if (prev === result.content) return false;
			}
			const slashIdx = targetPath.lastIndexOf('/');
			if (slashIdx > 0) {
				await this.ensureFolderPath(targetPath.slice(0, slashIdx), true);
			}
			await this.app.vault.adapter.write(targetPath, result.content);
		} else if (!existing) {
			const slashIdx = targetPath.lastIndexOf('/');
			if (slashIdx > 0) {
				await this.ensureFolderPath(targetPath.slice(0, slashIdx), false);
			}
			await this.app.vault.create(targetPath, result.content);
		} else {
			throw new Error(`Target path "${targetPath}" is a folder, not a file.`);
		}

		if (!silent && this.settings.showConfirmationNotices) {
			new Notice(`Compiled ${targetPath} (${result.lineCount} lines, ~${result.tokenCount} tokens).`);
		}
		return true;
	}

	/** Compiles and writes all enabled targets (or a selected profile's targets) simultaneously (Pro). */
	async compileAndWriteAllTargets(
		profile: RuleProfile | null,
		silent = false,
		skipIfUnchanged = false,
		skipOutputPaths?: ReadonlySet<string>,
	): Promise<CompileResult[]> {
		if (!isPro()) {
			if (!silent) proNotice(MULTI_TARGET_PRO_LEAD);
			return [];
		}
		const notes = await this.collectSourceNotes(profile);
		const targets = profile ? profile.targets : resolveActiveTargets(this.settings, true);
		const outputPathOverrides: Partial<Record<RuleTargetKind, string>> = profile
			? {}
			: { [this.settings.primaryTarget]: this.settings.outputPath };

		const existingByPath: Record<string, string> = {};
		for (const t of targets) {
			const override = outputPathOverrides[t]?.trim();
			const outPath = override
				? normalizeVaultPath(override)
				: defaultOutputPathForTarget(t, profile?.outputDir ?? '', profile?.name ?? 'obsidian-rules');
			existingByPath[outPath] = await readExistingVaultFile(this.app, outPath);
		}

		const results = compileMultiTarget(
			notes,
			targets,
			{
				outputDir: profile?.outputDir ?? '',
				profileSlug: profile?.name ?? 'obsidian-rules',
				maxLines: profile?.maxLines ?? this.settings.maxLines,
				maxTokens: profile?.maxTokens ?? this.settings.maxTokens,
				includeAttribution: this.settings.includeAttribution,
				cursorGlobs: profile?.cursorGlobs ?? this.settings.cursorGlobs,
				cursorAlwaysApply: profile?.cursorAlwaysApply ?? this.settings.cursorAlwaysApply,
			},
			true,
			existingByPath,
			outputPathOverrides,
		);

		const written: CompileResult[] = [];
		const failed: string[] = [];
		for (const r of results) {
			const normOut = normalizeVaultPath(r.outputPath).toLowerCase();
			if (skipOutputPaths?.has(normOut)) continue;
			try {
				const didWrite = await this.writeCompiledResult(r, true, skipIfUnchanged);
				if (didWrite || !skipIfUnchanged) written.push(r);
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : 'write error';
				failed.push(`${r.outputPath} (${msg})`);
			}
		}

		if (!silent && this.settings.showConfirmationNotices) {
			if (failed.length > 0) {
				new Notice(
					`Compiled ${written.length} target(s); failed: ${failed.join(', ')}.`,
				);
			} else if (written.length > 0) {
				const noun = written.length === 1 ? 'file' : 'files';
				new Notice(`Compiled ${written.length} rule target ${noun} (${written.map((r) => r.outputPath).join(', ')}).`);
			}
		}
		return written;
	}

	private scheduleAutoRecompileIfEligible(file: TAbstractFile): void {
		if (!isPro() || !this.settings.autoRecompile) return;
		if (!(file instanceof TFile) || file.extension !== 'md') return;
		if (isManagedOutputPath(file.path, this.getManagedOutputPaths())) return;

		if (this.isAutoCompiling) {
			this.pendingAutoRecompile = true;
			return;
		}
		if (this.autoRecompileTimer !== null) {
			window.clearTimeout(this.autoRecompileTimer);
		}
		this.autoRecompileTimer = window.setTimeout(() => {
			this.autoRecompileTimer = null;
			void this.runAutoRecompile();
		}, AUTO_RECOMPILE_DEBOUNCE_MS);
	}

	private async runAutoRecompile(): Promise<void> {
		if (!isPro() || !this.settings.autoRecompile || this.isAutoCompiling) return;
		this.isAutoCompiling = true;
		this.pendingAutoRecompile = false;
		try {
			const rootTargets = resolveActiveTargets(this.settings, true);
			const claimedPaths = new Set<string>(
				rootTargets.map((t) => {
					const out =
						t === this.settings.primaryTarget
							? this.settings.outputPath
							: defaultOutputPathForTarget(t);
					return normalizeVaultPath(out).toLowerCase();
				}),
			);
			await this.compileAndWriteAllTargets(null, true, true);
			for (const profile of this.settings.profiles) {
				// Skip any profile target whose path collides with root or an earlier profile output.
				await this.compileAndWriteAllTargets(profile, true, true, claimedPaths);
				for (const t of profile.targets) {
					const out = defaultOutputPathForTarget(t, profile.outputDir, profile.name);
					claimedPaths.add(normalizeVaultPath(out).toLowerCase());
				}
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : 'Auto-recompile failed.';
			if (this.settings.showConfirmationNotices) {
				new Notice(`Auto-recompile error: ${msg}`);
			}
		} finally {
			this.isAutoCompiling = false;
			if (!this.unloaded && this.pendingAutoRecompile) {
				this.pendingAutoRecompile = false;
				this.autoRecompileTimer = window.setTimeout(() => {
					this.autoRecompileTimer = null;
					void this.runAutoRecompile();
				}, AUTO_RECOMPILE_DEBOUNCE_MS);
			}
		}
	}
}

export const NOTEMODS_TIER2_META = { cutoff: '2026-12-04T00:00:00Z', oneTimeTier: 690565, monthlyTier: 690564, oneTimeUsd: 29, monthlyUsd: 9 };
