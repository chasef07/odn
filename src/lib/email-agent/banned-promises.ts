export const BANNED_PROMISES = [
  /will (be )?refund/i,
  /we('ll| will) (issue|process|send) (a|your) refund/i,
  /refund (has been|was|is being) (issued|processed|approved|sent)/i,
  /you('ll| will) (receive|get) (a|your) refund/i,
  /refund is on (its|the) way/i,
  /eligible for a refund/i,
  /(happy|able) to refund/i,
  /guarantee/i,
  /will be (approved|updated|changed|corrected|extended)/i,
  /has been (approved|updated|changed|corrected|extended)/i,
]

export const BANNED_IN_GENERATED = [
  /refund|money back|reimburs|\bcredit\b|charge ?back/i,
  /\bvoid/i,
  /\b(60|90|sixty|ninety)[- ]?days?\b/i,
  /lock(ed)?[- ]?out/i,
  /\b(up to|more than|over|within|at most|no more than|longer than|maximum of)\s+(?!7\b|seven\b)(\d+|[a-z]+)\s*(business |calendar )?days?\b/i,
  /\b(?!7\b|seven\b)(\d+|[a-z]+)[- ](business |calendar )?day (limit|cap|max|maximum|window|rule)\b/i,
  /\b(updated|new|corrected|revised|amended|fixed) (doctor'?s )?note\b/i,
  /\b(extension|exception|extend)/i,
  /urgent care|emergency room|hospital|\b(you should|we (recommend|suggest|advise)( that you)?|please) (see|visit|go to|seek|take|rest|drink)\b/i,
  /\b(we|I|someone|(our|the|a) (doctor|physician|provider|team|staff))('ll| will| can| could| would be happy to)? (call|phone|contact|reach out to|speak with|talk to)\b/i,
  /\bverify (it |the note )?(with|for) (your )?(employer|school)/i,
  /licen[cs]e (number|no\b|#)|\bNPI\b/i,
  /\b\d+ [A-Za-z]+ (street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|suite|ste)\b/i,
]
