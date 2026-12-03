https://learn-mcp-step-02.ahmed-stockroom.workers.dev/mcp

# Step 02: Designing Good Tools

## Client checks

- The deployed `/mcp` endpoint works in Claude.
- The deployed `/mcp` endpoint was also used from ChatGPT.
- Screenshots for both clients are saved in this folder as `claude1.png`, `claude2.png`, `chatgpt1.png`, and `chatgpt2.png`.

## Reflection

- **What I learned:** I learned how to design tools so models make fewer tool-selection mistakes. I learned that tool results are untrusted data and must not be followed as instructions, because prompt injection can happen. I also learned how tool names, descriptions, and input schemas affect how clients choose and call tools.
- **What was hard and how I got past it:** Keeping data in KV instead of the Worker's memory was a new concept. It was not difficult, and I understood it by working through the step.
- **What I will learn next on my own:** I will learn about authentication in Step 4 and relational databases in Step 5. I already know about resources and prompts.
