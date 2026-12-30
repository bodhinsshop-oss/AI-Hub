# Search and research

Open **Search & research** from Workspace. Search by keyword or paste an HTTP or HTTPS public URL. The default keyword provider is Bing RSS. AI Hub falls back to Wikipedia if Bing has no usable results or is unavailable. The provider for each query is shown with its results.

For a server you run, open the search provider settings and enter its SearXNG URL. Enable JSON in that instance's search output formats. With SearXNG enabled, AI Hub sends keyword searches to that instance only. [SearXNG Search API](https://docs.searxng.org/dev/search_api.html).

**Deep research** starts with an editable query plan. Review the plan, then run up to four queries. The tool combines results and tries to read up to eight public pages, giving preference to different domains. If a page cannot be read, the result remains available with its search snippet when present. Check the sources to share and select **Ask chat** to start a reply with the evidence. Source cards identify the provider and allow you to inspect page excerpts.

**Cancel search** stops further work and keeps results already collected while the research dock is open. Closing the dock discards its session. Synthesized answers retain citation metadata in the chat according to normal chat retention. Temporary chats stay out of chat history.

The tool follows workspace and project web permissions, asks before starting in Ask mode, and blocks web research in local-only chats and projects. The page reader accepts public websites, checks destination addresses before connecting, and does not send browser credentials. The optional SearXNG setting permits an explicitly selected local search server.

Run `node --test tests/research.test.mjs` for parser, routing, permission, and cancellation checks. Set `AI_HUB_RESEARCH_LIVE=1` to additionally verify the default public provider and page reader. After building, run `node scripts/research-smoke.mjs` for the isolated Electron dock check with a SearXNG fixture and a public Wikipedia source.
