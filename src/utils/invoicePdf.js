const PDFDocument = require('pdfkit')

// Built-in PDF fonts have no ₹ sign, so amounts are written as "INR 1,887.06"
const money = (currency, amount) => `${currency} ${Number(amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const COLORS = { brand: '#5B1A3A', text: '#222222', muted: '#6B6B6B', line: '#E5DDE2', soft: '#F7F1F4' }

// invoice: { company: { name, tagline, address, email, phone, license }, invoiceNo, date, title,
//   billTo: { name, lines: [...] }, details: [[label, value]], items: [{ description, amount }],
//   totals: [{ label, amount, bold }], currency }
// Resolves with the PDF file as a Buffer.
const buildInvoicePdf = (invoice) => new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `Invoice ${invoice.invoiceNo}`, Author: invoice.company.name } })
    const chunks = []
    doc.on('data', (chunk) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const left = 50
    const right = doc.page.width - 50
    const width = right - left
    const { company, currency } = invoice

    // Header: company on the left, invoice number and date on the right
    doc.fillColor(COLORS.brand).font('Helvetica-Bold').fontSize(22).text(company.name || 'ANVAYA', left, 50)
    doc.fillColor(COLORS.muted).font('Helvetica').fontSize(9)
    for (const line of [company.tagline, company.address, company.email, company.phone, company.license && `License / GSTIN: ${company.license}`]) {
        if (line) doc.text(line, left, doc.y + 2, { width: width / 2 })
    }
    const headerBottom = doc.y

    doc.fillColor(COLORS.brand).font('Helvetica-Bold').fontSize(18).text('INVOICE', left, 50, { width, align: 'right' })
    doc.fillColor(COLORS.text).font('Helvetica').fontSize(10)
        .text(`Invoice no: ${invoice.invoiceNo}`, left, doc.y + 4, { width, align: 'right' })
        .text(`Date: ${invoice.date}`, { width, align: 'right' })
        .fillColor('#1B7F3B').font('Helvetica-Bold').text('PAID', { width, align: 'right' })

    let y = Math.max(headerBottom, doc.y) + 20
    doc.moveTo(left, y).lineTo(right, y).strokeColor(COLORS.line).lineWidth(1).stroke()
    y += 15

    // Bill to (left) and payment details (right)
    doc.fillColor(COLORS.muted).font('Helvetica-Bold').fontSize(9).text('BILLED TO', left, y)
    doc.fillColor(COLORS.text).font('Helvetica-Bold').fontSize(11).text(invoice.billTo.name, left, doc.y + 3, { width: width / 2 - 10 })
    doc.font('Helvetica').fontSize(10)
    for (const line of invoice.billTo.lines.filter(Boolean)) doc.text(line, { width: width / 2 - 10 })
    const billBottom = doc.y

    const detailsX = left + width / 2 + 10
    doc.fillColor(COLORS.muted).font('Helvetica-Bold').fontSize(9).text('PAYMENT DETAILS', detailsX, y)
    let detailY = doc.y + 3
    for (const [label, value] of invoice.details.filter(([, value]) => value)) {
        doc.fillColor(COLORS.muted).font('Helvetica').fontSize(10).text(label, detailsX, detailY, { width: 90 })
        doc.fillColor(COLORS.text).text(String(value), detailsX + 90, detailY, { width: right - detailsX - 90 })
        detailY = doc.y + 2
    }

    // Items table
    y = Math.max(billBottom, detailY) + 25
    doc.rect(left, y, width, 24).fill(COLORS.soft)
    doc.fillColor(COLORS.brand).font('Helvetica-Bold').fontSize(10)
        .text('DESCRIPTION', left + 10, y + 8)
        .text('AMOUNT', left, y + 8, { width: width - 10, align: 'right' })
    y += 32

    doc.font('Helvetica').fontSize(10).fillColor(COLORS.text)
    for (const item of invoice.items) {
        doc.text(item.description, left + 10, y, { width: width - 150 })
        const rowBottom = doc.y
        doc.text(money(currency, item.amount), left, y, { width: width - 10, align: 'right' })
        y = Math.max(rowBottom, doc.y) + 8
        doc.moveTo(left, y - 4).lineTo(right, y - 4).strokeColor(COLORS.line).lineWidth(0.5).stroke()
    }

    // Totals (right side)
    y += 6
    const labelX = left + width / 2
    for (const total of invoice.totals) {
        doc.font(total.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(total.bold ? 12 : 10)
            .fillColor(total.bold ? COLORS.brand : COLORS.text)
            .text(total.label, labelX, y, { width: width / 2 - 130 })
            .text(money(currency, total.amount), labelX, y, { width: width / 2 - 10, align: 'right' })
        y = doc.y + 6
    }

    doc.fillColor(COLORS.muted).font('Helvetica').fontSize(9)
        .text('This is a computer-generated invoice and does not need a signature.', left, y + 30, { width, align: 'center' })
    if (company.email || company.phone) {
        doc.text(`Questions? Contact ${[company.email, company.phone].filter(Boolean).join(' / ')}`, { width, align: 'center' })
    }

    doc.end()
})

module.exports = { buildInvoicePdf }
