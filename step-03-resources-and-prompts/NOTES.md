Live `/mcp` URL: `https://learn-mcp-step-03.ahmed-stockroom.workers.dev/mcp`. Local development endpoint: `http://localhost:8787/mcp`.

# Step 03 notes: resources, prompts and tools

## Why MCP prompts are rarely used today

MCP prompts remain part of the protocol, but they are a comparatively uncommon feature. A prompt is a fixed, server-authored message template that the user must explicitly choose from a client menu or slash-command surface. Client support and discoverability vary, and a prompt mainly supplies a starting instruction rather than a reusable, multi-step playbook.

For a tiny, repeatable action such as asking for a notes summary, `summarize_notes` is a useful prompt example. For longer procedures that coordinate several tools and supporting references, Skills over MCP is a better fit. A skill can be discovered from short metadata and its full instructions and supporting files can be loaded only when needed (progressive disclosure). The client verifies the skill and applies its approval rules before loading it into model context. This can keep the workflow beside the server tools without requiring each user to install and maintain a separate copy. The Skills extension is still rolling out across clients, so standard MCP support does not guarantee that every client offers skill loading.

The selection and loading flow differs:

- **Prompt:** the user chooses it, usually from a menu or slash command. The client asks the server for the prompt with `prompts/get`, and the returned messages enter the conversation.
- **Skill:** the host can expose skill metadata to the model for selection, or let the user choose a skill. The host loads the full skill only when needed, through the skill-loading path, after verifying it and applying any required user approval. Merely reading a skill file as a resource does not activate it.

## Feature-by-feature design review

| Server feature | MCP kind | Why it belongs there |
| --- | --- | --- |
| `list_notes` | Tool | The model can choose when to search notes, choose a category and page through results. It returns structured note data. |
| `get_note` | Tool | The model can fetch a specific note when a user asks about it or needs its structured fields. This complements the resource path, which lets the host or user attach context deliberately. |
| `create_note` | Tool | Saving a note changes KV, so it is an action the model may request in response to the user. |
| `delete_note` | Tool | Deletion changes KV and is destructive, so it belongs in an explicit tool call with its destructive annotation. |
| `note://{id}` template and each listed `note://<id>` URI | Resource | A note is read-only reference data the host or user can browse and attach to context. The URI identifies the note and `resources/read` returns its text. |
| `summarize_notes` | Prompt | It is a user-selected starter workflow. It returns instructions to the model and has no storage side effects. Its optional `tag` focuses the requested summary. |
| Resource-list-changed notification | Supporting protocol notification | This is not a fourth primitive. It tells subscribed clients to refresh the available resource list after note creation or deletion. |
| `/mcp` Worker handler | Transport and server wiring | It routes MCP requests and notifications; it is not itself a tool, resource or prompt. |
| KV notes and schemas | Storage and validation implementation | These support all three MCP primitives but are not exposed as separate MCP features. |
| `src/bad-tool-design.ts` | Not registered; teaching example only | It demonstrates an intentionally vague, underspecified tool and is not part of the live server surface. |

## Claude client check

The deployed connector let Claude read the saved note resource. However, the Claude chat tools available during this check did not provide a way to invoke the server's `summarize_notes` prompt. Claude reported that limitation and summarized the note directly; that response confirms resource access, but does not show that Claude ran the MCP prompt. MCP Inspector lists `summarize_notes`, confirming that the server exposes it even though this Claude interface did not surface an invocation path.

In a later full Claude connector test, Claude said it listed five notes but received only counts, so it could not identify or read an existing note. It created, read and deleted a temporary `Connector test` note (ID `5a81996a-10bc-4853-996c-80c147c915a1`), and said that ID came from the `create_note` result. The total count stayed at five and the general count at two throughout its reported test, so list-based confirmation of the create/delete did not succeed. The create ID is evidence from the create response, not from `list_notes`.

A later Claude run could list the count but not the existing note's title or ID. The cause was visible in the tool response: `list_notes` returned note data in structured content, while its plain-text content contained only the count. Some clients may only present that text to the model. The text response now includes each note's title, category and ID, plus the pagination cursor when another page exists. Redeploy step 03 for clients to receive this change.

After a reported redeploy, a direct `tools/call` to the live endpoint still returned the old text (`Found 1 note(s).`) while its structured result contained the existing note: ID `14fd3746-4d0c-436e-a3e8-0b3d93a2d25e`, title `target`, category `general`. This confirms the deployed response had not picked up the text change at the time of the check. The ID and body were present in the structured result, but Claude did not receive them in the plain-text response it reported.

A subsequent client check reported that an unfiltered list stayed at 1 before, during and after a temporary note test, while the `general`-filtered list went from 2 to 1. The temporary note ID was `318166b8-5561-417b-88be-273aec3fa61b`; the learner reports deleting only that note. The implementation uses `note:` for the unfiltered KV prefix and `note:general:` for the category prefix, so the unfiltered result should include at least the general notes. The conflicting counts are consistent with KV's documented eventual consistency across locations, but the cause is not confirmed; inspect repeated results after propagation and compare the raw MCP tool output.

## ChatGPT client check

ChatGPT read the saved `target` note and reported its title, contents and gaps. It also created a temporary `Connector test` note, read it by its returned ID, deleted it, and confirmed it was gone while the original note remained. One list check did not show the temporary note even though direct retrieval by ID succeeded; this is recorded as an observed inconsistency, not a confirmed cause. The same plain-text list response gap documented above may explain why a client showed only a count, but does not by itself explain that inconsistent result. ChatGPT did not receive or invoke `summarize_notes`: asking it to use the prompt led it to say that the available connector actions exposed note listing/retrieval but no summarize-prompt action. Its summaries were composed from tool/resource responses, not from the MCP prompt. Inspector lists the prompt, so the server exposes it even though this ChatGPT connector interface did not offer a way to invoke it.

In a ChatGPT retest performed at the same time as a Claude test, ChatGPT completed the list/read/create/read/delete/verify flow: it listed five notes, read `target`, created and read a temporary general note, then deleted only that temporary note. ChatGPT said it got the existing note ID from `list_notes`, while Claude reported only a count and could not read an existing note. Inspector showed the note IDs in `structuredContent` and only the count in text `content`. In these runs, ChatGPT used the structured list result; Claude reported only the text content and did not use the structured output containing note IDs. This records the observed behavior for these client runs, not a general guarantee for every version of either client.

In the latest Claude test, Claude did receive the note titles and IDs from the list and read the “Northstar Foods seasonal reorder” note in full. It created, read and deleted the temporary “Connector test” note. It reported that the temporary note appeared in the `general`-filtered list but not in the unfiltered list, which continued to show five notes. This means the earlier Claude content-only issue appears resolved; the inconsistent unfiltered listing is a separate observation. Workers KV is eventually consistent, and Cloudflare documents that list changes may take up to 60 seconds or longer to appear ([KV list consistency](https://developers.cloudflare.com/kv/api/list-keys/)). That makes propagation delay possible, but this test did not establish the cause.

The MCP Inspector also warned that `nextCursor` was advertised with a JSON Schema `type` array for string and null. The local schema now preserves the nullable Zod validation while its MCP JSON Schema converter emits `anyOf` with separate string and null branches. A regression test checks the schema returned by `tools/list`. This local change passed the step tests and typecheck; it still needs to be deployed before checking the live endpoint for the new schema.

## What should move?

No live feature needs to move for this step. Keeping `list_notes` alongside the note resources is deliberate: the model can search and paginate with the tool, while the host or user can choose a particular note resource to attach. `get_note` overlaps in content with `resources/read`, but remains useful because it is model-controlled and returns structured note data. Keep `summarize_notes` small here to demonstrate prompts; when this workflow grows into a reusable procedure that spans several tools or needs reference files, move that playbook to a Skills over MCP implementation in step 10.

## Reflection

- **What I learned:** I learned how to choose among tools, resources and prompts for different jobs: the model chooses tools, the app or user chooses resources, and the user chooses prompts. I also learned that resources can provide the basis for widgets, resource templates can expose multiple resources dynamically, and skills are often more useful than prompts for reusable procedures. For compatibility, a server can include useful plain text as well as structured output, and nullable JSON Schema can use explicit `anyOf` branches.
- **What was hard and how I got past it:** The hardest part was comparing clients. ChatGPT used the structured list output while Claude initially reported only the count. Adding note IDs to the plain-text content resolved that in a later Claude test, which then read and managed notes. The latest test still found a mismatch between the unfiltered and `general`-filtered lists; I recorded it without claiming a cause.
- **What I will learn next on my own:** I will learn how to test eventual consistency in Workers KV and how MCP clients map tool output schemas, then verify that the deployed endpoint advertises the portable `nextCursor` schema.
