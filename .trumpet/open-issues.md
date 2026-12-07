# Open issues

- Pre-existing test failures (unrelated to the menu title change):
  `tests/server_feedback.test.js` ("comments the player's move without any
  current-position facts") and `tests/server_hint.test.js` ("serves level 1
  and 2 with different prompts and separate caches") each fail one assertion
  about coach prompt content. Verified on the pristine base (changes stashed):
  same 2 failures with 5 passing in those files. Full suite otherwise green
  (651 passed, 2 failed).
