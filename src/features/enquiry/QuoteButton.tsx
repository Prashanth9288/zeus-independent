import { type EnquiryWatch, quoteUrl } from '@/domain/whatsapp/links'

// B-1.4 stand-in (contract C7): a plain link. B-2.1 fills it in; the name and props never change.
export function QuoteButton({ watch }: { watch: EnquiryWatch }) {
  return (
    <a href={quoteUrl(watch)} target="_blank" rel="noopener noreferrer">
      Get a quote
    </a>
  )
}
