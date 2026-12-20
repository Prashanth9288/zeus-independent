import { INSTAGRAM_PROFILE_URL } from './constants'
import { LazyInstagramEmbed } from './LazyInstagramEmbed'

// B-2.7 (PRD PUB-11, contract C7): the Instagram block Person A's hub and brand pages render below the first view. It
// takes no props (the name and props never change). The server HTML holds only the heading, the profile link and the
// reserved space; Instagram's embed loads in the browser once the block is scrolled near (LazyInstagramEmbed).
export function InstagramFeed() {
  return (
    <section aria-label="Instagram">
      <h2>From our Instagram</h2>
      <LazyInstagramEmbed />
      <p>
        <a href={INSTAGRAM_PROFILE_URL} target="_blank" rel="noopener noreferrer">
          @zeuskickshyd on Instagram
        </a>
      </p>
    </section>
  )
}
