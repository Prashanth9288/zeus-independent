# Production check before launch (B-3.7)

Five things on the live pages, looked at from outside, before the launch day.

**State: not checked.** It needs the production address (B-3.3) and the live App Proxy (A-3.2, AP-29). Person B only looks:
never change the store.

## If a page has no noindex

**Stop and tell the owner at once.** The owner, or Person A with the owner beside them (AP-29), turns the App Proxy off.
Until launch (AP-31) every `/apps/zi/` answer must carry noindex, as a header or as a tag.

## Save three pages

Use the hub, one active brand and one active watch of it. In PowerShell, in a folder outside the repository; `<shop>` is
the shop's own web address:

```powershell
curl.exe -sS -D hub-headers.txt -o hub.html "https://<shop>/apps/zi/"
curl.exe -sS -D brand-headers.txt -o brand.html "https://<shop>/apps/zi/brands/<brand>"
curl.exe -sS -D watch-headers.txt -o watch.html "https://<shop>/apps/zi/brands/<brand>/<watch>"
```

If the shop answers with a human check instead of the page, do not work around it: open the page in a normal browser
window, press Ctrl+U and save what it shows.

`curl` runs no JavaScript, so a text found in these files is really in the page the server sends.

## The five checks

| # | Check | Where to look | Hub | Brand | Watch |
|---|---|---|---|---|---|
| 1 | **Title** comes from the app: it ends in `Zeus Independent`, and there is one `<title>` only | `<title>` | not checked | not checked | not checked |
| 2 | **Description** comes from the app: the page's own, and one only | `<meta name="description"` | not checked | not checked | not checked |
| 3 | **Real text**: the brand's or watch's name and one fact you can read on the screen | search the saved file | not checked | not checked | not checked |
| 4 | **Canonical**: the page's own public address, one only | `<link rel="canonical"` | not checked | not checked | not checked |
| 5 | **Noindex**, before launch | `X-Robots-Tag: noindex` in the headers file, or `<meta name="robots" content="noindex` in the page | not checked | not checked | not checked |

Expected canonical addresses:

| Page | Address |
|---|---|
| Hub | `https://<shop>/apps/zi/` |
| Brand | `https://<shop>/apps/zi/brands/<brand>`, also when the page is opened with a filter or a search |
| Watch | `https://<shop>/apps/zi/brands/<brand>/<watch>` |

An address with `localhost`, with the app's own production address or without `/apps/zi` means `ZI_PUBLIC_URL` is wrong.

Two titles, or the shop's own title, mean that the shop's theme adds its own around our page. Write down what you see and
open an issue `[for A]`: the App Proxy pages are Person A's.

## Result

Each cell above becomes `ok` or the fault, with the date. Save the six files outside the repository and name them in the
evidence file.

Checked by ______ on ______ at ______, build ______.
