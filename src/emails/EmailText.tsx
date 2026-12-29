import { Fragment } from 'react'
import { Link } from '@react-email/components'

const BOLD_OR_LINK = /(\*\*.+?\*\*|https:\/\/\S*[^\s.])/

function piece(text: string) {
  if (text.startsWith('**')) return <strong>{text.slice(2, -2)}</strong>
  if (text.startsWith('https://')) {
    return (
      <Link href={text} className="font-medium no-underline" style={{ color: '#009ed9' }}>
        {text}
      </Link>
    )
  }
  return text
}

export function EmailText({ children }: { children: string }) {
  return children.split('\n').map((line, lineIndex) => (
    <Fragment key={lineIndex}>
      {lineIndex > 0 && <br />}
      {line.split(BOLD_OR_LINK).map((part, partIndex) => (
        <Fragment key={partIndex}>{piece(part)}</Fragment>
      ))}
    </Fragment>
  ))
}
