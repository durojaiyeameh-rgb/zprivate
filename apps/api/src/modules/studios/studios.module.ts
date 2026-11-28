import { Module } from '@nestjs/common';
import { StudioAuthorisationService } from './studio-authorisation.service';
import { StudiosController } from './studios.controller';
import { StudiosService } from './studios.service';

@Module({ controllers: [StudiosController], providers: [StudiosService, StudioAuthorisationService], exports: [StudioAuthorisationService] })
export class StudiosModule {}
