package handler

import (
	"github.com/dbo-studio/dbo/internal/app/dto"
	serviceImportExport "github.com/dbo-studio/dbo/internal/service/import_export"
	"github.com/dbo-studio/dbo/pkg/apperror"
	"github.com/dbo-studio/dbo/pkg/logger"
	"github.com/dbo-studio/dbo/pkg/response"
	"github.com/gofiber/fiber/v3"
)

type ImportExportHandler struct {
	logger              logger.Logger
	importExportService serviceImportExport.IImportExport
}

func NewImportExportHandler(logger logger.Logger, importExportService serviceImportExport.IImportExport) *ImportExportHandler {
	return &ImportExportHandler{
		logger:              logger,
		importExportService: importExportService,
	}
}

func (h ImportExportHandler) Start(c fiber.Ctx) error {
	req := new(dto.ImportRequest)
	if err := c.Bind().Body(req); err != nil {
		return response.ErrorBuilder().FromError(apperror.BadRequest(err)).Send(c)
	}

	if err := req.Validate(); err != nil {
		return response.ErrorBuilder().FromError(apperror.Validation(err)).Send(c)
	}

	result, err := h.importExportService.Import(c, req)
	if err != nil {
		return response.ErrorBuilder().FromError(apperror.BadRequest(err)).Send(c)
	}

	return response.SuccessBuilder().WithData(result).WithMessage("Import job started").Send(c)
}

func (h ImportExportHandler) Export(c fiber.Ctx) error {
	req := new(dto.ExportRequest)
	if err := c.Bind().Body(req); err != nil {
		return response.ErrorBuilder().FromError(apperror.BadRequest(err)).Send(c)
	}

	if err := req.Validate(); err != nil {
		return response.ErrorBuilder().FromError(apperror.Validation(err)).Send(c)
	}

	result, err := h.importExportService.Export(c, req)
	if err != nil {
		h.logger.Error(err.Error())
		return response.ErrorBuilder().FromError(err).Send(c)
	}

	return response.SuccessBuilder().WithMessage("Export job started").WithData(result).Send(c)
}

func (h ImportExportHandler) ExportEstimate(c fiber.Ctx) error {
	req := new(dto.ExportRequest)
	if err := c.Bind().Body(req); err != nil {
		return response.ErrorBuilder().FromError(apperror.BadRequest(err)).Send(c)
	}

	if err := req.Validate(); err != nil {
		return response.ErrorBuilder().FromError(apperror.Validation(err)).Send(c)
	}

	result, err := h.importExportService.ExportEstimate(c, req)
	if err != nil {
		h.logger.Error(err.Error())
		return response.ErrorBuilder().FromError(err).Send(c)
	}

	return response.SuccessBuilder().WithData(result).Send(c)
}

func (h ImportExportHandler) Preview(c fiber.Ctx) error {
	req := new(dto.ImportPreviewRequest)
	if err := c.Bind().Body(req); err != nil {
		return response.ErrorBuilder().FromError(apperror.BadRequest(err)).Send(c)
	}

	if err := req.Validate(); err != nil {
		return response.ErrorBuilder().FromError(apperror.Validation(err)).Send(c)
	}

	result, err := h.importExportService.ImportPreview(c, req)
	if err != nil {
		return response.ErrorBuilder().FromError(apperror.BadRequest(err)).Send(c)
	}

	return response.SuccessBuilder().WithData(result).Send(c)
}
