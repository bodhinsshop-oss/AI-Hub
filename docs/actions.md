# Desktop actions

`runAction` approves each normalized action through the supplied `authorize` callback. It accepts literal `true` as a grant. The caller owns the approval UI, current permissions and policy for saved grants. Check those policies again for each new action.

File operations accept project-relative paths. They reject traversal, linked paths, special files and common credential filenames. File reads and writes are restricted to UTF-8 text up to 64 KiB. Common credential filenames are screened, so keep other sensitive files out of granted projects. Project paths assume the local filesystem is trusted and other processes are not adversarially replacing directories during an operation.

A terminal grant gives the command the current user's computer privileges. Commands start in the project folder, or the user’s home folder in a regular chat. It can still access files outside the project and use the network. The app keeps a 64 KiB preview of long output with the first and last lines. Commands can continue until they finish or the user presses Stop. Cancellation attempts to stop the command process tree. Processes that intentionally detach, launch a separate service or finish an external action may outlive cancellation.

Browser actions open approved HTTP and HTTPS URLs in the default browser. App actions open approved absolute local paths. Local-only projects still use the saved desktop permissions. Approved actions can contact websites and other network services.

The web reader fetches readable text from an approved HTTP or HTTPS address, including local sites. It keeps the same address for each origin during a request. Redirects to another origin go through the same web permission as the initial page. The reader uses no cookies or credentials, and does not execute JavaScript. It can return excerpts from static HTML and supported text formats. Use the browser for pages that rely on scripts or require sign-in.
