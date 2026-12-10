# Development requirements

## Roles and approval

- The user owns creative direction, feature design, and hands-on testing. The assistant handles technical implementation and verification.
- Begin application implementation only after the user and assistant agree on the features and architecture.
- Explain any steps the user needs to perform in beginner-friendly language.

## Engineering

- Support Windows, macOS, and Linux. Choose cross-platform technologies and keep platform-specific code isolated when needed.
- Develop in small, incremental changes. Keep code modular, organized, and reusable.
- Prioritize stability, performance, and resource efficiency.
- Test and verify features before considering them complete. Report what was tested and which platforms still need verification.
- Avoid unnecessary paid dependencies.

## Documentation and version control

- Maintain documentation that explains the software's architecture and functionality.
- Keep a development roadmap and changelog current.
- Use Git for version control. Obtain the user's explicit approval before committing or pushing changes.
- Keep credentials, API keys, and generated build files out of Git. Use appropriate ignore rules and store secrets outside tracked files.
- Plan for automated Windows, macOS, and Linux builds through GitHub Actions as the project matures.
