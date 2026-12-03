# Bad tool design: `save`

The deliberately weak example is in [`src/bad-tool-design.ts`](src/bad-tool-design.ts). It is kept separate and is not registered by the live Worker.

| Weak example: `save` | Good example: `create_note` |
| --- | --- |
| The name does not say what gets saved. | The name says exactly what action and record type it handles. |
| It has no description, so the model cannot tell when to use it. | Its description gives the purpose, examples, and when to use a related tool. |
| Both fields are optional, unbounded strings with no explanation. | Title, body, and category are required; sizes are limited and category is an enum. Each field is described. |
| It replies only “Done.”, giving no note ID or usable result. | It returns the saved note as structured content and a short confirmation with the note ID. |

The better definition gives the model clearer signals for tool selection and arguments. Its schema rejects incomplete or out-of-range calls, and its result gives the model information it can use in follow-up requests.
