// B-1.4 stand-in (contract C7): a plain link to the profile. B-2.7 replaces it with the official embed,
// lazy-loaded below the first view on the hub and brand pages; the name and props never change.
export function InstagramFeed() {
  return (
    <a href="https://www.instagram.com/zeuskickshyd/" target="_blank" rel="noopener noreferrer">
      @zeuskickshyd on Instagram
    </a>
  )
}
