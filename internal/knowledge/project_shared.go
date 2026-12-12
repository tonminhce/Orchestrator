package knowledge

import (
	"context"
	"fmt"
	"strings"

	"agentflow/internal/apperr"
	"agentflow/internal/domain"
)

// ProjectStore is an optional Store extension that persists Project-Shared
// Knowledge Connectors accessible to every member and LOOP agent in a project.
type ProjectStore interface {
	ListProjectKnowledgeConnectors(projectID string) []domain.KnowledgeConnector
	GetProjectKnowledgeConnector(projectID, id string) (domain.KnowledgeConnector, bool)
	GetAccessibleKnowledgeConnector(ownerUserID int64, projectID, id string) (domain.KnowledgeConnector, bool)
	PutProjectKnowledgeConnector(conn domain.KnowledgeConnector) error
	DeleteProjectKnowledgeConnector(projectID, id string) (bool, error)
}

func (s *Service) projectStore() ProjectStore {
	if s == nil || s.store == nil {
		return nil
	}
	ps, _ := s.store.(ProjectStore)
	return ps
}

func projectSecretBindID(projectID, connectorID string) string {
	return "proj:" + strings.TrimSpace(projectID) + ":" + strings.TrimSpace(connectorID)
}

// ListProjectConnectors returns client-safe copies of all project-shared
// knowledge connectors attached to projectID.
func (s *Service) ListProjectConnectors(projectID string) []domain.KnowledgeConnector {
	ps := s.projectStore()
	if ps == nil {
		return nil
	}
	raw := ps.ListProjectKnowledgeConnectors(projectID)
	out := make([]domain.KnowledgeConnector, 0, len(raw))
	for _, c := range raw {
		out = append(out, c.Public())
	}
	return out
}

// CreateProjectConnector validates, seals credentials for, and persists one
// Project-Shared Knowledge Connector scoped to projectID.
func (s *Service) CreateProjectConnector(_ context.Context, actorUserID int64, projectID string, input ConnectorInput) (domain.KnowledgeConnector, error) {
	ps := s.projectStore()
	if ps == nil {
		return domain.KnowledgeConnector{}, apperr.New(apperr.Unavailable, "project-shared knowledge storage is unavailable")
	}
	projectID = strings.TrimSpace(projectID)
	if projectID == "" {
		return domain.KnowledgeConnector{}, apperr.New(apperr.Invalid, "projectId is required")
	}
	typ := strings.ToLower(strings.TrimSpace(input.Type))
	factory, ok := s.registry.Factory(typ)
	if !ok {
		return domain.KnowledgeConnector{}, apperr.New(apperr.Invalid, fmt.Sprintf("unsupported knowledge connector type %q", input.Type))
	}
	name := strings.TrimSpace(input.Name)
	if name == "" {
		return domain.KnowledgeConnector{}, apperr.New(apperr.Invalid, "connector name cannot be empty")
	}
	var rawCfg domain.KnowledgeConnectorConfig
	if input.Config != nil {
		rawCfg = *input.Config
	}
	endpoint, cfg, secret, err := factory.ValidateAndNormalize(input.Endpoint, rawCfg, input.Secret, false)
	if err != nil {
		return domain.KnowledgeConnector{}, err
	}
	id := strings.TrimSpace(input.ID)
	if id == "" {
		id = s.generateID(typ)
	}
	if _, exists := ps.GetProjectKnowledgeConnector(projectID, id); exists {
		return domain.KnowledgeConnector{}, apperr.New(apperr.Invalid, fmt.Sprintf("connector ID %q already exists in this project", id))
	}
	sealed, err := SealSecret(0, projectSecretBindID(projectID, id), secret)
	if err != nil {
		return domain.KnowledgeConnector{}, err
	}
	enabled := true
	if input.Enabled != nil {
		enabled = *input.Enabled
	}
	now := s.now().UTC()
	conn := domain.KnowledgeConnector{
		ID:               id,
		OwnerUserID:      actorUserID,
		Scope:            domain.KnowledgeScopeProject,
		ProjectID:        projectID,
		Name:             name,
		Type:             factory.Meta().Type,
		Endpoint:         endpoint,
		Config:           cfg,
		SecretEnc:        sealed,
		SecretConfigured: sealed != "",
		Enabled:          enabled,
		CreatedAt:        now,
		UpdatedAt:        now,
	}
	if err := ps.PutProjectKnowledgeConnector(conn); err != nil {
		return domain.KnowledgeConnector{}, apperr.New(apperr.Invalid, err.Error())
	}
	saved, ok := ps.GetProjectKnowledgeConnector(projectID, id)
	if !ok {
		return conn.Public(), nil
	}
	return saved.Public(), nil
}

// DeleteProjectConnector deletes one project-shared connector.
func (s *Service) DeleteProjectConnector(projectID, id string) (bool, error) {
	ps := s.projectStore()
	if ps == nil {
		return false, apperr.New(apperr.Unavailable, "project-shared knowledge storage is unavailable")
	}
	return ps.DeleteProjectKnowledgeConnector(projectID, id)
}

// ResolveAccessibleConnector resolves either a personal connector owned by
// ownerUserID or a project-shared connector attached to projectID.
func (s *Service) ResolveAccessibleConnector(ownerUserID int64, projectID, connectorID string) (domain.KnowledgeConnector, Connector, error) {
	if meta, conn, err := s.ResolveEnabledConnector(ownerUserID, connectorID); err == nil {
		return meta, conn, nil
	}
	ps := s.projectStore()
	if ps == nil || strings.TrimSpace(projectID) == "" {
		return domain.KnowledgeConnector{}, nil, ErrConnectorNotFound
	}
	meta, ok := ps.GetProjectKnowledgeConnector(projectID, connectorID)
	if !ok {
		return domain.KnowledgeConnector{}, nil, ErrConnectorNotFound
	}
	if !meta.Enabled {
		return domain.KnowledgeConnector{}, nil, ErrConnectorDisabled
	}
	factory, ok := s.registry.Factory(meta.Type)
	if !ok {
		return domain.KnowledgeConnector{}, nil, apperr.New(apperr.Invalid, fmt.Sprintf("unsupported knowledge connector type %q", meta.Type))
	}
	secret, err := OpenSecret(0, projectSecretBindID(projectID, meta.ID), meta.SecretEnc)
	if err != nil {
		return domain.KnowledgeConnector{}, nil, err
	}
	spec := ConnectorSpec{
		ID:          meta.ID,
		OwnerUserID: meta.OwnerUserID,
		Name:        meta.Name,
		Type:        meta.Type,
		Endpoint:    meta.Endpoint,
		Config:      meta.Config,
		Secret:      secret,
		UpdatedAt:   meta.UpdatedAt,
	}
	inst, err := factory.New(spec)
	if err != nil {
		return domain.KnowledgeConnector{}, nil, err
	}
	return meta.Public(), inst, nil
}
