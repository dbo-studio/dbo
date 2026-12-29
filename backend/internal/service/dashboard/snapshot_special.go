package serviceDashboard

import (
	"cmp"
	"fmt"
	"image"
	"math"
)

func (p *snapshot) metric() {
	spec := p.spec
	key := spec.Y[0]
	label := cmp.Or(spec.Ylabel, key)
	p.text(24, 80, 910, label, 0x52647b, false)
	value := measure(p.rows[0][key])

	switch spec.Type {
	case "number":
		display := cellText(p.rows[0][key])
		if _, ok := asNumber(p.rows[0][key]); ok {
			display = p.number(value)
		}

		p.text(24, 137, 940, display, palette(0), true)
	case "gauge":
		goal := spec.Goal
		if goal <= 0 {
			goal = max(100, value)
		}

		start := -math.Pi / 2
		p.arc(500, 292, 172, 146, start, start+2*math.Pi, 0xe0e9f4)

		if value > 0 {
			p.arc(500, 292, 172, 146, start, start+2*math.Pi*min(value/goal, 1), palette(0))
		}

		p.text(385, 292, 235, p.number(value), 0x17253e, true)
		p.text(385, 326, 235, " / "+p.number(goal), 0x53657c, false)
	case "trend":
		last := len(p.rows) - 1
		value = measure(p.rows[last][key])
		p.text(24, 138, 850, p.number(value), 0x17253e, true)

		if last == 0 {
			return
		}

		previous := measure(p.rows[last-1][key])

		delta := "Previous: " + p.number(previous)
		if previous != 0 {
			delta += fmt.Sprintf("   %+.1f%%", 100*(value-previous)/math.Abs(previous))
		}

		c := uint32(0x0d9488)
		if value < previous {
			c = 0xb83a52
		}

		p.text(24, 172, 920, delta, c, false)

		var bounds plotScale

		for i, row := range p.rows {
			v := measure(row[key])
			if i == 0 {
				bounds = plotScale{v, v}
			}

			bounds.include(v)
		}

		var prev image.Point

		for i, row := range p.rows {
			pt := image.Pt(35+930*i/last, 432-int(212*bounds.fraction(measure(row[key]))))
			if i > 0 {
				p.line(prev, pt, c)
			}

			prev = pt
		}

		p.text(35, 469, 420, p.category(0), 0x53657c, false)
		p.text(770, 469, 205, p.category(last), 0x53657c, false)
	}
}

// Pie and funnel use the first measure, with categories in the chart's saved order.
func (p *snapshot) parts() {
	key := p.spec.Y[0]
	rows := p.rows[:min(snapshotPoints, len(p.rows))]

	var peak, total float64
	for _, row := range rows {
		peak = max(peak, measure(row[key]))
	}

	if peak == 0 {
		p.text(24, 92, 940, "No positive values", 0x52647b, false)
		return
	}

	for _, row := range rows {
		total += max(0, measure(row[key])) / peak
	}

	arc := -math.Pi / 2

	labels := 18
	if p.spec.Type == "funnel" {
		labels = 16
	}

	for i, row := range rows {
		v := max(0, measure(row[key]))
		if p.spec.Type == "pie" {
			end := arc + (v/peak)/total*2*math.Pi
			if end > arc {
				p.arc(256, 290, 196, 0, arc, end, palette(i))
			}

			arc = end
		} else {
			a := int(212 * (v / peak))

			b := 0
			if i+1 < len(rows) {
				b = int(212 * (max(0, measure(rows[i+1][key])) / peak))
			}

			y := 75 + i*416/len(rows)
			bottom := 75 + (i+1)*416/len(rows)
			p.shape(palette(i), image.Pt(255-a, y), image.Pt(255+a, y), image.Pt(255+b, bottom), image.Pt(255-b, bottom))
		}

		if i < labels {
			y := 85 + i*23
			p.rect(514, y-11, 12, 12, palette(i))
			p.text(535, y, 255, p.category(i), 0x233851, false)
			p.text(800, y, 180, p.number(v), 0x233851, false)
		}
	}

	if len(rows) > labels {
		p.text(514, 499, 440, fmt.Sprintf("+ %d other labels", len(rows)-labels), 0x53657c, false)
	}

	p.cutNote()
}

const (
	matrixHeader     = 88
	matrixLabels     = 165
	matrixCell       = 90
	matrixCellHeight = 26
)

type matrixKey struct{ row, column string }
type snapshotMatrix struct {
	rows, columns []string
	cells         map[matrixKey]float64
	bounds        plotScale
}

// Pivot duplicate (category, group) pairs by summing the first measure, as in the report.
func (p *snapshot) grouped() snapshotMatrix {
	g := snapshotMatrix{cells: make(map[matrixKey]float64)}
	seenRows, seenColumns := map[string]bool{}, map[string]bool{}

	for i, row := range p.rows {
		x, col := p.category(i), cellText(row[p.spec.Group])
		if !seenRows[x] {
			g.rows = append(g.rows, x)
			seenRows[x] = true
		}

		if !seenColumns[col] {
			g.columns = append(g.columns, col)
			seenColumns[col] = true
		}

		g.cells[matrixKey{x, col}] += measure(row[p.spec.Y[0]])
	}

	for _, value := range g.cells {
		g.bounds.include(value)
	}

	return g
}

func (p *snapshot) matrix(g snapshotMatrix) {
	n := min(len(g.columns), (p.img.Bounds().Dx()-matrixLabels)/matrixCell)
	m := min(len(g.rows), (p.img.Bounds().Dy()-matrixHeader-36)/matrixCellHeight)
	width := (p.img.Bounds().Dx() - matrixLabels - 10) / n
	p.text(20, 76, 140, p.spec.X, 0x53657c, false)

	for j, col := range g.columns[:n] {
		p.text(matrixLabels+5+j*width, 76, width-8, col, 0x465974, false)
	}

	for i, row := range g.rows[:m] {
		y := matrixHeader + matrixCellHeight*i
		p.text(20, y+17, 140, row, 0x34435d, false)

		for j, col := range g.columns[:n] {
			v, present := g.cells[matrixKey{row, col}]
			if !present {
				continue
			}

			x := matrixLabels + j*width
			bg := uint32(0xf0f5fa)

			if p.spec.Type == "heatmap" {
				shade := uint32(g.bounds.fraction(v) * 150)
				bg = (235-shade)<<16 | (247-shade/2)<<8 | (254 - shade/3)
			}

			p.rect(x, y, width-2, 24, bg)
			p.text(x+6, y+17, width-10, p.number(v), 0x233851, false)
		}
	}

	if m < len(g.rows) || n < len(g.columns) {
		p.text(20, p.img.Bounds().Dy()-11, 930, fmt.Sprintf("Preview %d of %d rows and %d of %d columns", m, len(g.rows), n, len(g.columns)), 0x53657c, false)
	}
}
