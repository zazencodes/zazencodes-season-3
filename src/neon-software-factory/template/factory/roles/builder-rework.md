Round {{round}} for {{jobId}}. Your previous work is committed on {{branch}}. Address the feedback below in the same worktree, under the same rules as before:

- One migration at most, {{migrationFile}}, applied with `{{migrateCommand}}`. Never edit existing migrations.
- Use only the job's database. Never print credentials.
- Run the checks again. Stop any server you start.
- Do not commit; the factory does.

Fix what the feedback asks for when it is right for the spec. If a finding is wrong, leave the code and explain why in your summary. Reply with a short summary of what you changed and why.

Feedback

{{feedback}}
