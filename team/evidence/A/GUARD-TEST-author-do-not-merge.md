# Guard test: wrong author for an a/ branch (do not merge)

Throw-away file for B-1.11's done-when, opened at the owner's request on 22 Dec 2026. This branch has the `a/` prefix,
but its pull request comes from the owner's account (Prashanth9288), not Person A's (Durgam-vamshi, the name in
`.github/CODEOWNERS`). The ownership guard on GitHub must fail it. The pull request is closed without merging.
