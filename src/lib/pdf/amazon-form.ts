import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib'
import type { Submission } from '@/db/types'
import {
  addDays,
  dateOnlyFromUtcDate,
  formatDateOnly,
  todayET,
  type DateOnly,
  type Instant,
} from '@/lib/dates'
import { formatReferenceId } from './generate-pdf'

const PROVIDER = {
  name: 'Jason Buchwald, MD',
  practice: 'Urgent Care / Telehealth',
  phone: '888-597-8420',
  address: '20774 NE 32nd Avenue, Aventura, FL 33180',
  hours: 'M-S 8a-5p',
  fax: '888-597-8820',
}

const TEXT_SIZE = 10
const SMALL_TEXT_SIZE = 9
const NAME_WIDTH = 152
const WIDE_DATE = { step: 29.72, blank: 25, size: 10 }
const NARROW_DATE = { step: 24.72, blank: 20, size: 8.5 }

export type AmazonFormAnswers = {
  submission: Pick<
    Submission,
    'patientFirstName' | 'patientLastName' | 'patientDateOfBirth' | 'firstDayOff' | 'lastDayOff'
  >
  condition: string
  visitDate: Date
  signedAt: Instant
}

function printable(font: PDFFont, text: string): string {
  const known = new Set(font.getCharacterSet())
  const isKnown = (char: string) => known.has(char.codePointAt(0) ?? 0)
  return Array.from(text.trim().replace(/\s+/g, ' ').normalize('NFC'))
    .map((char) => {
      if (isKnown(char)) return char
      const plain = char.normalize('NFKD').replace(/\p{M}/gu, '')
      if (plain && Array.from(plain).every(isKnown)) return plain
      throw new Error(`The Amazon form cannot print the character "${char}"`)
    })
    .join('')
}

function wrap(font: PDFFont, label: string, text: string, size: number, widths: number[]) {
  const words = text.split(' ')
  const lines = widths.map((width) => {
    let line = ''
    while (words.length > 0) {
      const next = line ? `${line} ${words[0]}` : words[0]
      if (font.widthOfTextAtSize(next, size) > width) break
      line = next
      words.shift()
    }
    return line
  })
  if (words.length > 0) {
    throw new Error(`${label} is too long for the Amazon form. Shorten it and try again`)
  }
  return lines
}

function writer(page: PDFPage, font: PDFFont) {
  const fromTop = (y: number) => page.getHeight() - y

  return {
    text(value: string, x: number, y: number, size = TEXT_SIZE) {
      page.drawText(value, { x, y: fromTop(y), size, font })
    },
    date(day: DateOnly, x: number, y: number, blanks: typeof WIDE_DATE) {
      const [year, month, date] = day.split('-')
      ;[month, date, year].forEach((part, index) => {
        const inset = (blanks.blank - font.widthOfTextAtSize(part, blanks.size)) / 2
        page.drawText(part, {
          x: x + index * blanks.step + inset,
          y: fromTop(y),
          size: blanks.size,
          font,
        })
      })
    },
    check(x: number, y: number) {
      page.drawSvgPath('M -3.5 -4 L -1 -0.5 L 4 -9', { x, y: fromTop(y), borderWidth: 1.4 })
    },
  }
}

export function generateAmazonFormFilename(submissionId: string): string {
  return `amazon-health-care-provider-form-${formatReferenceId(submissionId)}.pdf`
}

export async function generateAmazonFormPDF({
  submission,
  condition,
  visitDate,
  signedAt,
}: AmazonFormAnswers): Promise<Buffer> {
  const assets = join(process.cwd(), 'src', 'lib', 'pdf', 'assets')
  const [blank, initialsImage, signatureImage] = await Promise.all([
    readFile(join(assets, 'amazon-provider-form.pdf')),
    readFile(join(assets, 'provider-initials.png')),
    readFile(join(process.cwd(), 'public', 'images', 'doctor-signature.png')),
  ])
  const pdf = await PDFDocument.load(blank)
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const initials = await pdf.embedPng(initialsImage)
  const signature = await pdf.embedPng(signatureImage)
  const [first, second] = pdf.getPages()
  const front = writer(first, font)
  const back = writer(second, font)

  const leaveStart = dateOnlyFromUtcDate(submission.firstDayOff)
  const returnDay = addDays(dateOnlyFromUtcDate(submission.lastDayOff), 1)
  const visit = dateOnlyFromUtcDate(visitDate)

  const name = printable(font, `${submission.patientFirstName} ${submission.patientLastName}`)
  if (font.widthOfTextAtSize(name, TEXT_SIZE) <= NAME_WIDTH) {
    front.text(name, 153, 184)
  } else {
    wrap(font, 'The patient name', name, SMALL_TEXT_SIZE, [NAME_WIDTH, NAME_WIDTH]).forEach(
      (line, index) => front.text(line, 153, 178 + index * 10, SMALL_TEXT_SIZE)
    )
  }
  front.text(formatDateOnly(dateOnlyFromUtcDate(submission.patientDateOfBirth)), 438, 184)
  front.text(formatDateOnly(leaveStart), 153, 240)
  front.text(formatDateOnly(returnDay), 438, 240)

  front.check(426, 306)
  front.check(76.8, 561)
  const [besideOther, belowOther] = wrap(
    font,
    'The A2 answer',
    printable(font, condition),
    TEXT_SIZE,
    [412, 536]
  )
  front.text(besideOther, 162, 561)
  front.text(belowOther, 38, 578)
  front.check(438.4, 592)

  front.date(returnDay, 277, 624.5, WIDE_DATE)
  front.date(visit, 121.74, 641, NARROW_DATE)
  front.date(visit, 261.44, 641, NARROW_DATE)
  front.text('N/A', 433, 641)
  front.check(76.8, 674.5)
  front.date(leaveStart, 170.18, 690.5, WIDE_DATE)

  back.check(49.2, 156.3)
  back.date(returnDay, 278.38, 156, WIDE_DATE)

  back.text(PROVIDER.name, 54, 273.5)
  back.text(PROVIDER.practice, 254, 273.5)
  back.text(PROVIDER.phone, 411, 273.5)
  back.text(PROVIDER.address, 54, 310, SMALL_TEXT_SIZE)
  back.text(PROVIDER.hours, 254, 310)
  back.text(PROVIDER.fax, 411, 310)
  back.text(formatDateOnly(todayET(signedAt), 'numeric'), 411, 347)

  second.drawImage(signature, { x: 150, y: 792 - 370, ...signature.scaleToFit(100, 44) })
  first.drawImage(initials, { x: 547, y: 792 - 728, ...initials.scaleToFit(12, 22) })
  second.drawImage(initials, { x: 547, y: 792 - 757, ...initials.scaleToFit(12, 22) })

  return Buffer.from(await pdf.save())
}
