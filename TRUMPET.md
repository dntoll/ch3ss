# Trumpet compatibility

Trumpet is a project control app for people working with coding agents.
It reads the artifacts committed to a project to show what it is meant to do,
how it is built, what it looks like, and what the agent actually verified.
Keeping those artifacts current lets people make decisions from the same
snapshot of the project.

Accurate reporting takes priority over passing tests or making the project
look good. Report failures, skipped checks, missing measurements, and
limitations as they are. Never invent results, omit known failures, or
weaken tests to make a report look better.

## Agent maintenance

The agent making a change owns the upkeep of the affected Trumpet files.
Review them before finishing and include any updates in the same change.

- Update requirements and their code and test references when behavior changes.
- Refresh the test report after each local test run with line coverage enabled.
- Update the architecture manifest when components, responsibilities, major
  technologies, or dependencies change.
- Update the view manifest and recapture affected screenshots when a screen is
  added, changed, or removed. Reuse the documented demo states.
- Verify that the manifests describe the current project and that every
  referenced screenshot is tracked. Report any upkeep you could not complete.

## Open issues

Track `.trumpet/open-issues.md`. When something makes it difficult to meet the
requested instructions or finish the work, record the problem as soon as
you identify it. Describe the affected work, the impact, what you tried,
and what would unblock it. Keep unresolved issues current. Remove resolved
issues and record their resolution in the work report. An empty list can be
stated as “No open issues.”

## Work report

Before handing off finished work, update the local file
`.trumpet/commit-report.md` with an overview of the latest work. Summarize
what changed, what was verified and with what result, and what remains
unfinished or unverified. Reference the open issues file when relevant.
Use plain Markdown headings, paragraphs, bullet lists, and inline code in
both reports. Keep secrets and private data out of both files.

## Requirements

- Record each behavior in `requirements.md` at the repository root with a
  unique snake_case name, such as `document_requirements`. Use a Markdown
  heading such as `## document_requirements` with the description below it,
  or a bullet with a backticked name followed by a dash and the description.
- Cite the name where it is implemented and tested with a `REQ: <name>`
  comment.
- Every requirement is covered by tests where possible. When a requirement
  cannot be unit-tested, requirements.md records how it is verified instead.
- Requirements are expected to change: when a new or updated requirement
  conflicts with an old one, update the code, tests, and requirements.md
  together so the three stay consistent.

## Tests and test reports

- Before changing behavior, write a failing test, implement the minimum
  needed to pass it, and then refactor. Run the relevant tests before
  finishing.
- Run local tests with line coverage enabled using the repository's existing
  test and coverage tools. Record the measured line counts in the report.
- After each local test run, write a UTF-8 JSON report to
  `.trumpet/test-report.json` relative to the repository root, even if tests
  fail. Keep the report out of Git.
- Set `schemaVersion` to `1`, `commit` to the full Git commit ID checked out
  for the run, and `dirty` to whether the working tree or index contained
  uncommitted changes when the run started.
- In `tests`, map each reported test file path to `"failed"` if any test in
  the file failed, `"passed"` if at least one passed and none failed, or
  `"skipped"` if all tests in the file were skipped.
- In `coverage`, map each measured source file path to an object with integer
  counts `coveredLines` and `totalLines`. Require
  `0 <= coveredLines <= totalLines` and `totalLines > 0`.
- Use repository-relative paths with forward slashes. Omit files with unknown
  results. Use an empty object for `tests` if no test results were produced
  and for `coverage` only if the coverage-enabled run produced no line
  measurements. Replace the previous report with the current run.

## Architecture

Maintain `.trumpet/architecture.json` as UTF-8 JSON with `schemaVersion: 1`.
Group real runtime layers or parts, such as Client, Server, Worker, or Data.
Document major components, their responsibilities, major frameworks or services,
and directional dependencies. Update the manifest when these change.

- `groups` is an ordered array of objects with `name` and `components`.
- Each component has a unique lowercase `id` (letters, digits, underscores or
  hyphens, starting with a letter), a `name`, a short `description`, and a
  `technologies` array of major framework, runtime, or service names.
- `connections` is an array of objects with `from` and `to` component IDs and
  a `description` explaining what flows from the former to the latter. Use an
  empty array when there are no dependencies worth documenting.

```json
{
  "schemaVersion": 1,
  "groups": [
    {
      "name": "Client",
      "components": [
        {
          "id": "browser",
          "name": "Browser UI",
          "description": "Displays application data.",
          "technologies": ["HTML"]
        }
      ]
    }
  ],
  "connections": []
}
```

## Views

Maintain `.trumpet/views.json` as UTF-8 JSON with `schemaVersion: 1` and a
`views` array in display order. Capture representative user-facing views in
a real browser or the project's normal UI test tool. Use reproducible demo
data and a stable viewport. Keep screenshots free of secrets, private data,
and unrelated browser chrome. Refresh the screenshots when the UI changes.

Each entry has a unique lowercase `id` (same syntax as component IDs), a
human-readable `title`, a `description` of the screen and its state, and an
`image` path. Store committed PNGs under `.trumpet/screenshots/`, with names
using only letters, digits, underscores and hyphens. Keep each PNG at or
below 8 MiB. For a gallery that includes its own screen, capture the gallery
with the other screenshots visible.

```json
{
  "schemaVersion": 1,
  "views": [
    {
      "id": "settings",
      "title": "Settings",
      "description": "Default preferences with a demo account.",
      "image": ".trumpet/screenshots/settings.png"
    }
  ]
}
```

Version the manifests, screenshots, requirements, and open issues in Git.
Keep the work report and test report local in the checkout. The build service
copies them to its local report store and associates them with the resulting
commit. For manual work on Trumpet itself, run
`node --env-file-if-exists=.env src/collect-reports.ts` from the checkout
after committing. Run tests and capture screenshots locally using the
project's own tools.
