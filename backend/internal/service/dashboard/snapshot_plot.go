package serviceDashboard

import (
	"cmp"
	"image"
	"image/color"
	"math"
	"strconv"
	"strings"
)

type plotScale struct{ low, high float64 }

func (s *plotScale) include(v float64) {
	s.low = min(s.low, v)
	s.high = max(s.high, v)
}

func (s plotScale) fraction(value float64) float64 {
	if s.high == s.low {
		return 0
	}

	scale := math.Max(math.Abs(s.low), math.Abs(s.high))

	return (value/scale - s.low/scale) / (s.high/scale - s.low/scale)
}

func (p *snapshot) plot() {
	spec := p.spec
	keys := spec.Y
	rows := p.rows[:min(snapshotPoints, len(p.rows))]

	if spec.Type == "scatter" {
		keys = keys[:1]
	}

	horizontal := spec.Type == "row"
	stacked := spec.Stacked && (spec.Type == "bar" || spec.Type == "row" || spec.Type == "area")

	var values, sizes plotScale

	xs := plotScale{low: math.Inf(1), high: math.Inf(-1)}

	for _, row := range rows {
		var pos, neg float64

		for _, key := range keys {
			v := measure(row[key])
			if stacked {
				pos += max(0, v)
				neg += min(0, v)
			} else {
				values.include(v)
			}
		}

		values.include(pos)
		values.include(neg)

		if spec.Type == "scatter" {
			xs.include(measure(row[spec.X]))
			sizes.include(math.Max(0, measure(row[spec.Size])))
		}
	}

	const left, right, top, bottom = 142, 958, 100, 423

	horizontalValue := func(n float64) int { return left + int(values.fraction(n)*(right-left)) }
	verticalValue := func(n float64) int { return bottom - int(values.fraction(n)*(bottom-top)) }

	for i := 0; i <= 4; i++ {
		ratio := float64(i) / 4

		n := values.low*(1-ratio) + values.high*ratio
		if horizontal {
			x := horizontalValue(n)
			p.rect(x, top, 1, bottom-top, 0xdde5ee)
			p.text(x-22, bottom+23, 97, p.number(n), 0x465974, false)
		} else {
			y := verticalValue(n)
			p.rect(left, y, right-left, 1, 0xdde5ee)
			p.text(14, y+5, left-21, p.number(n), 0x465974, false)

			if spec.Type == "scatter" && xs.low != xs.high {
				p.text(left+i*(right-left)/4-19, bottom+23, 78, strconv.FormatFloat(xs.low*(1-ratio)+xs.high*ratio, 'g', 5, 64), 0x465974, false)
			}
		}
	}

	yTitle := cmp.Or(spec.Ylabel, strings.Join(keys, ", "))

	xTitle := cmp.Or(spec.Xlabel, spec.X)
	if horizontal {
		xTitle, yTitle = yTitle, xTitle
	}

	p.text(16, 78, 943, yTitle, 0x44546a, false)
	p.text(430, 472, 440, xTitle, 0x44546a, false)

	prev := make([]image.Point, len(keys))
	previousBase := make([]int, len(keys))

	groups := len(keys)
	if stacked || spec.Type == "combo" {
		groups = 1
	}

	end := len(rows)
	for i, row := range rows {
		x := left + (2*i+1)*(right-left)/(2*end)

		y := top + (2*i+1)*(bottom-top)/(2*end)
		if horizontal {
			if i%((end+12)/13) == 0 {
				p.text(16, y+5, left-20, p.category(i), 0x465974, false)
			}
		} else if spec.Type != "scatter" && i%((end+7)/8) == 0 {
			p.text(x-40, bottom+23, 85, p.category(i), 0x465974, false)
		}

		var positive, negative float64

		for j, key := range keys {
			v := measure(row[key])
			base := 0.0

			if stacked {
				if v >= 0 {
					base = positive
					positive += v
				} else {
					base = negative
					negative += v
				}
			}

			paint := palette(j)
			point := image.Pt(x, verticalValue(base+v))

			switch {
			case spec.Type == "scatter":
				if row[spec.X] == nil || row[key] == nil {
					continue
				}

				point.X = left + int(xs.fraction(measure(row[spec.X]))*(right-left))
				if xs.high == xs.low {
					point.X = (left + right) / 2
				}

				radius := 4
				if spec.Size != "" {
					radius += int(9 * math.Sqrt(sizes.fraction(max(0, measure(row[spec.Size])))))
				}

				p.arc(point.X, point.Y, radius, 0, 0, 2*math.Pi, paint)
			case spec.Type == "line" || spec.Type == "area" || (spec.Type == "combo" && j > 0):
				if i > 0 {
					if spec.Type == "area" {
						c := ink(paint).C.(color.RGBA)
						shade := uint32(192+c.R/4)<<16 | uint32(192+c.G/4)<<8 | uint32(192+c.B/4)
						p.shape(shade, prev[j], point, image.Pt(point.X, verticalValue(base)), image.Pt(prev[j].X, previousBase[j]))
					}

					p.line(prev[j], point, paint)
				}

				if end < 75 {
					p.arc(point.X, point.Y, 3, 0, 0, 2*math.Pi, paint)
				}

				prev[j] = point
				previousBase[j] = verticalValue(base)
			default:
				span := right - left
				if horizontal {
					span = bottom - top
				}

				width := float64(span) * 0.8 / float64(end*groups)

				pos := float64(j)
				if stacked {
					pos = 0
				}

				offset := int(math.Round((pos - float64(groups)/2) * width))
				thick := max(1, int(width))

				if horizontal {
					a, b := horizontalValue(base), horizontalValue(base+v)
					p.rect(min(a, b), y+offset, max(1, absInt(a-b)), thick, paint)
				} else {
					a, b := verticalValue(base), point.Y
					p.rect(x+offset, min(a, b), thick, max(1, absInt(a-b)), paint)
				}
			}
		}
	}

	for i, name := range keys {
		x, y := 22+(i%5)*192, 505+24*(i/5)
		p.rect(x, y-11, 11, 11, palette(i))
		p.text(x+17, y, 170, name, 0x34435d, false)
	}

	p.cutNote()
}

func absInt(v int) int { return max(v, -v) }
