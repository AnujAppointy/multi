# Agent Decision Handoff Demo

This demo proves the core Multigents promise:

> Agent B receives Agent A's durable decision before Agent B starts work.

The fast regression lives in `src/lib/agent-decision-handoff.demo.test.ts`.
The visible local walkthrough lives in `scripts/demo-decision-handoff.mjs`.

## What It Proves

1. A planner agent publishes a durable decision.
2. An implementer agent receives a queued job with a target intent.
3. Multigents builds a context pack for the implementer before the job is claimed.
4. The context pack contains the planner's decision as a typed coordination card.
5. The generated effective prompt tells the implementer to read `.multigents/context.md` before acting.
6. When the connector claims the job, it receives the same context pack.

## Fast Proof

```bash
npm test -- src/lib/agent-decision-handoff.demo.test.ts
```

Expected result:

```text
1 test passed
```

## Local Connector Walkthrough

Start the app:

```bash
npm run dev
```

In another terminal, run:

```bash
npm run demo:decision-handoff
```

The script uses the real HTTP APIs and connector loop:

1. registers a planner agent
2. registers an implementer agent
3. publishes the planner's durable decision
4. queues the implementer's job
5. runs the connector once against a temporary demo repo
6. verifies that `.multigents/context.md` contains the planner decision before the implementer command runs

To inspect the generated demo repo after the command exits:

```bash
npm run demo:decision-handoff -- --keep
```

Generated proof files:

- `.multigents/context.md`
- `agent-b-effective-prompt.txt`
- `agent-b-shared-context.md`

## In-App Guided Demo

Open Awareness at `http://localhost:3000` and click `Create Demo State` in the Coordination demo band.

That button uses `/api/demo/decision-handoff` to:

1. connect the manual Generic provider
2. register a planner agent
3. register an implementer agent
4. publish the planner decision
5. queue the implementer with the matching context pack

Awareness refreshes after the action, so the new agents, shared context, context pack count, and queued job are visible in the product.

The button also renders a compact proof card with:

- the queued implementer
- the context pack id
- the durable decision
- why the decision matched the implementer job
- the next action the implementer should follow
- the `.multigents/context.md` target
- a bounded preview of the exact context pack content Agent B will read

Click `Simulate Connector Claim` inside that proof card to move the demo job from queued to claimed. The follow-up proof verifies that the connector receives the same context pack id that was attached when Agent B was queued.

Awareness also shows this as a coordination receipt. Receipts are derived from normal jobs, job events, and context packs, so the same proof pattern applies to real Workbench runs after the demo.

## Demo Story

Agent A publishes:

```text
Decision: Keep session signing on the backend for renewal tokens.
Next: implement backend regression coverage for session renewal.
```

Agent B is then queued with:

```text
Implement backend session renewal regression test and cite the auth decision.
```

Before Agent B acts, Multigents attaches a context pack with:

- card type: `decision`
- relevance: matching the session renewal intent
- next action: use this card before planning the matching work
- durable layer: `durable_decision`
- run layer: `run_hint`

The job prompt does not dump noisy context into the agent request. It points the agent at `.multigents/context.md`, where the connector writes the focused shared context before the command runs.

## Why This Matters

This is the smallest proof that Multigents is more than a launcher. It shows the coordination loop:

```text
Agent A decision -> structured shared context -> Agent B queued job -> connector claim -> Agent B acts with teammate context
```

That loop should stay protected as the product grows.
