# Code workspace

Open **Workspace → Code**, then open the current project or choose a folder. Select a file from the tree to edit it in Monaco. **Save** and Ctrl+S write the selected file. Drafts stay in memory for the current AI Hub session. If a file changes on disk before you save, the editor keeps your draft and asks you to reopen the file. Discard the draft only after keeping any changes you need.

The editor supports UTF-8 text files up to 1 MiB. It skips linked files and directories, credential names, common generated folders, and Git metadata. The selected folder defines the file scope.

## Git

Open the repository root, then select **Git** to see changed files. Select a file to read its staged and working tree patches, or preview an untracked text file. **Refresh Git** reloads the change list. Git must be installed. The editor shows repository directories with a local Git metadata directory. Use the regular Terminal for linked worktree layouts or larger patches.

## Checkpoints

Open and save a file, then create a checkpoint from the **Checkpoints** tab. Checkpoints are stored locally outside the repository. To restore one, select it, compare the current file with the saved version, then confirm **Restore checkpoint**. AI Hub makes a checkpoint of the current file before restoring. Each open folder retains its 24 newest checkpoints.

## Tests

When the open folder matches the active chat’s project, the **Tests** tab can prefill a command in Terminal. Review and run it from Terminal. Terminal permissions and approval settings apply.

## Verification

Run `node --test tests/code.test.mjs` for filesystem scope, stale-save checks, Git parsing and actual patches, and checkpoint restore. Run `npm run build` and `node scripts/code-smoke.mjs` to exercise Monaco and project actions in an isolated AI Hub profile.
