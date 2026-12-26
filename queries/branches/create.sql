-- Makes a branch or finds the one there is, keeping what the CLI says of its commit.
SELECT c ->> 'problem' AS problem, c ->> 'id' AS id, COALESCE(CAST(:createOnly AS boolean), false) AND COALESCE(CAST(c ->> 'existed' AS boolean), false) AS taken, c ->> 'name' AS name
FROM create_branch(:projectId, :person, :type, :branch, (
  SELECT jsonb_object_agg(g.key, g.value) FROM jsonb_each(CAST(:git AS jsonb) -> 'git') g
  WHERE g.key IN ('provider', 'source', 'ghUsername', 'ghUserAvatarUrl', 'commitAuthorName', 'commitMessage', 'commitRef', 'commitSha', 'dirty', 'remoteUrl', 'pullRequestNumber', 'pullRequestTitle', 'pullRequestState')
), :hash, :sealed, COALESCE(CAST(:createOnly AS boolean), false)) c
