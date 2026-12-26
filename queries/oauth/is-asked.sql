-- Whether a code is one an agent asks to come in with.
SELECT EXISTS (SELECT FROM oauth_codes c WHERE c.code_hash = :codeHash) AS "isAgent"
