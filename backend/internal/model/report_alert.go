package model

type ReportAlert struct {
	CardID    uint    `json:"cardId"`
	Operator  string  `json:"operator"`
	Column    string  `json:"column"`
	Threshold float64 `json:"threshold"`
	Cooldown  int     `json:"cooldown"`
}
