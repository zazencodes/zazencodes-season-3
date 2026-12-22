-- The three welcome emails, ready to send as examples. Edit them in the admin app.
-- Each is sent delay_days after the previous one (email 1 on confirmation).

INSERT INTO welcome_emails (position, subject, preview_text, body_json, delay_days, updated_at) VALUES
  (1, 'Welcome! Here''s your first download', 'Thanks for confirming. Here''s what you signed up for.',
  '{"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Thanks for confirming. This is the first of three welcome emails, and it comes with "}, {"type": "text", "text": "your first download", "marks": [{"type": "bold"}]}, {"type": "text", "text": "."}]}, {"type": "paragraph", "content": [{"type": "text", "text": "Edit this email in the admin app under Welcome: change the words, point the button at your own file or page, and save."}]}, {"type": "button", "attrs": {"href": "https://example.com/downloads/welcome-1.pdf", "label": "Download part 1 (PDF)"}}, {"type": "paragraph", "content": [{"type": "text", "text": "The second email arrives in three days."}]}]}',
  0, '2026-12-15T00:00:00.000Z');

INSERT INTO welcome_emails (position, subject, preview_text, body_json, delay_days, updated_at) VALUES
  (2, 'Part 2 of 3', 'The second of your three welcome emails.',
  '{"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Here''s part two, as promised."}]}, {"type": "paragraph", "content": [{"type": "text", "text": "Each welcome email is sent "}, {"type": "text", "text": "three days", "marks": [{"type": "bold"}]}, {"type": "text", "text": " after the one before it. You can change the gap for each email in the app."}]}, {"type": "button", "attrs": {"href": "https://example.com/downloads/welcome-2.pdf", "label": "Download part 2 (PDF)"}}, {"type": "paragraph", "content": [{"type": "text", "text": "The last one arrives in three days."}]}]}',
  3, '2026-12-15T00:00:00.000Z');

INSERT INTO welcome_emails (position, subject, preview_text, body_json, delay_days, updated_at) VALUES
  (3, 'Part 3 of 3, and what comes next', 'The last welcome email, then the regular newsletter.',
  '{"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "This is the last of the three welcome emails."}]}, {"type": "button", "attrs": {"href": "https://example.com/downloads/welcome-3.pdf", "label": "Download part 3 (PDF)"}}, {"type": "paragraph", "content": [{"type": "text", "text": "From here on you''ll get the regular "}, {"type": "text", "text": "newsletter", "marks": [{"type": "bold"}]}, {"type": "text", "text": ". Hit reply any time: it reaches a real inbox."}]}]}',
  3, '2026-12-15T00:00:00.000Z');
