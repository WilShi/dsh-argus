/** Office preview parsing: docx -> html, xlsx -> sheets, pptx -> slides. */
import AdmZip from 'adm-zip'
import mammoth from 'mammoth'
import XLSX from 'xlsx'

export async function officePreview(path: string) {
  const ext = (path.split('.').pop() ?? '').toLowerCase()
  if (ext === 'docx') {
    const r = await mammoth.convertToHtml({ path })
    return { kind: 'office-doc', html: r.value, messages: r.messages.slice(0, 5).map(m => m.message) }
  }
  if (ext === 'xlsx' || ext === 'xlsm' || ext === 'xls') {
    const wb = XLSX.readFile(path, { sheetRows: 200 })
    const sheets = wb.SheetNames.slice(0, 12).map(name => {
      const rows: string[][] = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '' }) as string[][]
      return { name, rows: rows.slice(0, 200).map(r => r.map(c => String(c ?? ''))) }
    })
    return { kind: 'office-sheet', sheets }
  }
  if (ext === 'pptx') {
    const zip = new AdmZip(path)
    const entries = zip.getEntries().filter(e => /^ppt\/slides\/slide\d+\.xml$/.test(e.entryName))
      .sort((a, b) => {
        const na = parseInt(a.entryName.match(/slide(\d+)/)?.[1] ?? '0', 10)
        const nb = parseInt(b.entryName.match(/slide(\d+)/)?.[1] ?? '0', 10)
        return na - nb
      })
    const slides = entries.slice(0, 60).map(e => {
      const xml = e.getData().toString('utf8')
      const texts = [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1])
      const relName = e.entryName.replace('slides/', 'slides/_rels/') + '.rels'
      const rels = zip.getEntry(relName)?.getData().toString('utf8') ?? ''
      const images: string[] = []
      for (const m of rels.matchAll(/Target="\.\.\/media\/([^"]+)"/g)) {
        const media = zip.getEntry('ppt/media/' + m[1])
        if (media && images.length < 6) {
          const ext2 = (m[1].split('.').pop() ?? '').toLowerCase()
          const mime = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(ext2) ? 'image/' + (ext2 === 'jpg' ? 'jpeg' : ext2) : null
          if (mime) images.push('data:' + mime + ';base64,' + media.getData().toString('base64'))
        }
      }
      return { texts, images }
    })
    return { kind: 'office-slides', slides }
  }
  throw Object.assign(new Error('unsupported office format'), { code: 'fs-unsupported' })
}
