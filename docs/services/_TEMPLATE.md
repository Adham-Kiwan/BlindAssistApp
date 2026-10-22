# <Service name>

> Copy this file to `docs/services/<service>.md` and fill it in. Plain language: the owner must be able to explain every part to an instructor.

## What it does (2–3 sentences)

## Where it sits (diagram)

```mermaid
flowchart LR
  A[Input] --> B[This service] --> C[Output]
```

## Main flow (sequence diagram)

```mermaid
sequenceDiagram
  participant Caller
  participant Service
  Caller->>Service: request
  Service-->>Caller: response
```

## File-by-file walkthrough

| File           | Job          | Key idea                    |
| -------------- | ------------ | --------------------------- |
| `path/to/file` | what it does | the one thing to understand |

## Algorithms explained simply

(For each algorithm: what problem it solves, how it works in 3–5 lines, why this threshold/parameter.)

## Inputs, outputs, config

(Endpoints, message formats, environment variables.)

## How to run and check it

(Commands, expected output.)

## Likely instructor questions

(Mirror the important ones into `docs/DEFENSE.md`.)
