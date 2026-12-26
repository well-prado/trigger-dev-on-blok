-- Whether a branch was named in a way that says none.
SELECT CAST(:said AS text) IS NOT NULL AND git_branch(CAST(:said AS text)) IS NULL AS invalid
