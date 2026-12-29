package databaseMysql

import (
	databaseContract "github.com/dbo-studio/dbo/internal/database/contract"
	"github.com/dbo-studio/dbo/internal/database/ddl"
)

var (
	_ databaseContract.DatabaseRepository       = (*MySQLRepository)(nil)
	_ databaseContract.AIContextRepository      = (*MySQLRepository)(nil)
	_ databaseContract.AIMetadataRepository     = (*MySQLRepository)(nil)
	_ databaseContract.DBToolsRepository        = (*MySQLRepository)(nil)
	_ databaseContract.TableStructureRepository = (*MySQLRepository)(nil)
	_ databaseContract.WritePreviewRepository   = (*MySQLRepository)(nil)
	_ databaseContract.CatalogProvider          = (*MySQLRepository)(nil)
	_ ddl.TablePlanBuilder                      = (*MySQLRepository)(nil)
)
