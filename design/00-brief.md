# Brief — SubZeroDev.Studio

> The problem, the non-goals and the definition of done are mine. A model may interrogate this
> file (`/brief`) or type it from my answers (`/interview`). It may not originate it from an idea.

## Problem
Content for [SubZeroDev Game Engine](https://github.com/The-Running-Dev/SubZeroDev.GameEngine)
campaigns has no tooling. The engine's Carried Forward list records it as not yet built: a visual
node editor, content balancing tools, and AI authoring assistants. Studio is all three, so that
campaigns can be authored, balanced and drafted with AI help by people who never touch code or
JSON.

## What we do instead today (and what it costs)
Campaigns are written by hand as engine source and built through the engine package's
`/authoring` entry.

## Who it is for
- Me, authoring my own games.
- Other authors later, including non-developer writers who never touch code or JSON. The
  interface has to hide the campaign format from them.

## Non-goals
<The binding list. Everything here is out of scope for every agent, permanently, until this file changes.>
-

## Definition of done
<What must be true. Checkable statements, not aspirations.>
-

## Narrowest useful version
All three tools, built one at a time, in this order:

1. **The visual editor.** It covers all three engine kinds from the start: `story-graph`,
   `simulation` and `world-graph`. It shows a graph where the content is a graph (story-graph
   nodes, simulation event chains) and a map where the content is a map (world-graph's tile
   grids and what stands on them). It uses structured forms for simulation's definition tables
   (jobs, courses, housing, items, events, NPCs and the rest).
2. **Balancing tools**, built on the editor's model.
3. **The AI authoring assistant**, built on the editor's model.

## Environment
- Runs locally on the author's machine, against campaign files on disk. No accounts, and it
  works offline.
- Its own repository. It consumes the published engine package
  (`@the-running-dev/game-engine`) and the engine's portable format. No editor UI code or its
  dependencies enter the GameEngine repository, which stays a pure library.
- The portable format is the engine's JSON authoring direction. The GameEngine decision of
  2026-12-10 recorded this, and S191 publishes the format's JSON Schema.
- Studio authors campaigns for the engine's existing kinds. A new kind is engine code: the
  GameEngine brief's non-goals rule out kinds authored by third parties.
- AI-drafted content passes the same engine validation as hand-written content. That boundary
  is set in GameEngine `10-design.md` §9.

## Lifespan
<Throwaway / one season / maintained for years. This determines how much of the pipeline below is worth running.>

## Assumptions and open questions
- Assumed: maintained for years, like the engine it serves.
- Assumed: single-user. One author works on one campaign folder at a time, with no concurrent
  editing.
- Assumed non-goal: hosted authoring, accounts and cloud storage. Local was chosen over "local
  first, hosted later". Hosting, if it ever comes, belongs to
  [SubZeroDev.Platform](https://github.com/The-Running-Dev/SubZeroDev.Platform).
- Assumed done (editor): an author opens an existing campaign of each kind from disk, edits it
  and saves it. The engine's validation passes on the saved result, and the saved campaign
  plays in the engine.
- Assumed done (editor): a non-developer creates a new story-graph campaign from nothing and
  plays it, without opening a code or JSON file.
- Assumed done (balancing and AI): no criteria yet. Each is defined when its turn in the order
  comes.
- Open: the editor's file format. It could be authored source, the built campaign, or the
  portable format. GameEngine's Carried Forward names this as a design decision. It decides
  what Studio reads and writes, and whether existing hand-written campaigns can be opened.
- Open: the AI assistant's model provider and dependency. GameEngine needs a dependency
  decision first. GameEngine Carried Forward also makes W77's author-facing validator its
  precondition.
