package sqlguard

import (
	"fmt"

	"github.com/blastrain/vitess-sqlparser/sqlparser"
)

// Parse is sqlparser.Parse without its panics: the library dereferences nil on statements like SHOW TABLES.
func Parse(sql string) (stmt sqlparser.Statement, err error) {
	defer func() {
		if r := recover(); r != nil {
			stmt, err = nil, fmt.Errorf("sql parser: %v", r)
		}
	}()

	return sqlparser.Parse(sql)
}
